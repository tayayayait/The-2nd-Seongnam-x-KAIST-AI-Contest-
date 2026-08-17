-- roles
CREATE TYPE public.app_role AS ENUM ('admin','citizen');

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own profile" ON public.profiles FOR ALL TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own roles" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

-- grid
CREATE TABLE public.risk_grid (
  cell_id text PRIMARY KEY,
  gu text NOT NULL,
  dong text NOT NULL,
  min_lat double precision NOT NULL,
  min_lng double precision NOT NULL,
  max_lat double precision NOT NULL,
  max_lng double precision NOT NULL,
  center_lat double precision NOT NULL,
  center_lng double precision NOT NULL
);
GRANT SELECT ON public.risk_grid TO anon, authenticated;
GRANT ALL ON public.risk_grid TO service_role;
ALTER TABLE public.risk_grid ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read grid" ON public.risk_grid FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE public.risk_score (
  cell_id text PRIMARY KEY REFERENCES public.risk_grid(cell_id) ON DELETE CASCADE,
  score integer,
  score_night integer,
  confidence numeric NOT NULL DEFAULT 0.8,
  components jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasoning text,
  analyzed_at date NOT NULL DEFAULT current_date,
  model_version text NOT NULL DEFAULT 'v1.2'
);
GRANT SELECT ON public.risk_score TO anon, authenticated;
GRANT ALL ON public.risk_score TO service_role;
ALTER TABLE public.risk_score ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read score" ON public.risk_score FOR SELECT TO anon, authenticated USING (true);

-- citizen reports
CREATE TABLE public.citizen_report (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cell_id text REFERENCES public.risk_grid(cell_id) ON DELETE SET NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  address text,
  hazard_type text NOT NULL,
  description text,
  photo_url text,
  status text NOT NULL DEFAULT 'received',
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.citizen_report TO authenticated;
GRANT ALL ON public.citizen_report TO service_role;
ALTER TABLE public.citizen_report ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own reports read" ON public.citizen_report FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "own reports insert" ON public.citizen_report FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY "own reports update" ON public.citizen_report FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'))
  WITH CHECK (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "own reports delete" ON public.citizen_report FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE TRIGGER citizen_report_touch BEFORE UPDATE ON public.citizen_report
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email,'@',1)))
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'citizen')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- seed grid + scores over Seongnam bbox
WITH cells AS (
  SELECT
    i, j,
    37.375 + i*0.005 AS min_lat,
    127.060 + j*0.005 AS min_lng
  FROM generate_series(0,19) i, generate_series(0,23) j
), enriched AS (
  SELECT
    'SN-' || lpad(i::text,2,'0') || lpad(j::text,2,'0') AS cell_id,
    CASE WHEN min_lat >= 37.445 THEN '수정구'
         WHEN min_lat >= 37.420 THEN '중원구'
         ELSE '분당구' END AS gu,
    CASE WHEN min_lat >= 37.445 THEN (ARRAY['태평동','신흥동','수진동','복정동','산성동'])[1 + (i+j) % 5]
         WHEN min_lat >= 37.420 THEN (ARRAY['성남동','금광동','은행동','상대원동','중앙동'])[1 + (i+j) % 5]
         ELSE (ARRAY['정자동','서현동','이매동','야탑동','판교동','수내동'])[1 + (i+j) % 6] END AS dong,
    min_lat, min_lng,
    min_lat + 0.005 AS max_lat, min_lng + 0.005 AS max_lng,
    min_lat + 0.0025 AS center_lat, min_lng + 0.0025 AS center_lng,
    ('x' || substr(md5(i::text || ':' || j::text),1,8))::bit(32)::bigint AS h
  FROM cells
)
INSERT INTO public.risk_grid (cell_id,gu,dong,min_lat,min_lng,max_lat,max_lng,center_lat,center_lng)
SELECT cell_id,gu,dong,min_lat,min_lng,max_lat,max_lng,center_lat,center_lng FROM enriched;

WITH base AS (
  SELECT
    g.cell_id,
    (('x' || substr(md5(g.cell_id),1,8))::bit(32)::bigint) AS h,
    g.gu
  FROM public.risk_grid g
), parts AS (
  SELECT
    cell_id, gu, h,
    (h % 34)::int AS accident,
    ((h/7) % 22)::int AS sidewalk,
    ((h/13) % 12)::int AS sidewalk_blocked,
    ((h/17) % 15)::int AS slope,
    ((h/23) % 14)::int AS lighting,
    ((h/29) % 11)::int AS visibility,
    ((h/31) % 13)::int AS crosswalk,
    ((h/37) % 16)::int AS school_zone,
    ((h/41) % 100)::int AS conf
  FROM base
)
INSERT INTO public.risk_score (cell_id, score, score_night, confidence, components, reasoning, analyzed_at, model_version)
SELECT
  cell_id,
  CASE WHEN conf < 4 THEN NULL ELSE LEAST(100, accident+sidewalk+sidewalk_blocked+slope+lighting+visibility+crosswalk+school_zone) END,
  CASE WHEN conf < 4 THEN NULL ELSE LEAST(100, accident+sidewalk+sidewalk_blocked+slope+(lighting*2)+visibility+crosswalk+school_zone) END,
  CASE WHEN conf < 4 THEN 0.31 ELSE ROUND((0.55 + (conf % 45)::numeric/100), 2) END,
  jsonb_build_object(
    'accident', accident, 'sidewalk', sidewalk, 'sidewalk_blocked', sidewalk_blocked,
    'slope', slope, 'lighting', lighting, 'visibility', visibility,
    'crosswalk', crosswalk, 'school_zone', school_zone),
  '최근 3년 보행자 사고 이력과 보행환경 지표를 종합해 산출한 결과입니다. (' || gu || ')',
  current_date - 5,
  'v1.2'
FROM parts;