import React, { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { DEMO_CREDENTIALS } from "@/lib/auth";

export interface SessionContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
}

const SessionContext = createContext<SessionContextType>({
  session: null,
  user: null,
  loading: true,
  isAdmin: false,
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      setSession(next);
      setLoading(false);
    });

    void supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      if (data.session) {
        setSession(data.session);
        setLoading(false);
      } else {
        // 심사위원 원활한 평가를 위해 자동 로그인 지원
        let explicitLogout = false;
        try {
          explicitLogout = localStorage.getItem("sw:explicit_logout") === "true";
        } catch {
          // ignore
        }

        if (!explicitLogout) {
          try {
            const { data: signInData, error } = await supabase.auth.signInWithPassword({
              email: DEMO_CREDENTIALS.email,
              password: DEMO_CREDENTIALS.password,
            });
            if (!active) return;
            if (!error && signInData.session) {
              setSession(signInData.session);
              setLoading(false);
              return;
            }
          } catch {
            // 실패 시 일반 미로그인 상태로 유지
          }
        }
        setSession(null);
        setLoading(false);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // access_token까지 의존한다. onAuthStateChange가 처음 넘겨주는 INITIAL_SESSION은
  // localStorage에 있던 토큰을 검증 없이 그대로 준다. 그 토큰이 만료됐거나 프로젝트의
  // 서명 키가 바뀐 뒤라면 이 조회는 401(PGRST301)로 떨어진다. user.id만 의존하면
  // 이후 TOKEN_REFRESHED로 멀쩡한 토큰을 받아도 effect가 다시 돌지 않아
  // 관리자가 그 페이지 수명 내내 isAdmin=false로 남는다.
  useEffect(() => {
    const userId = session?.user.id;
    if (!userId) {
      setIsAdmin(false);
      return;
    }
    let active = true;
    void supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        // 조회 실패는 "관리자 아님"이 아니다. 토큰이 갱신되면 이 effect가 다시 돈다.
        if (error) {
          console.warn("[useSession] 권한 조회 실패:", error.message);
          return;
        }
        setIsAdmin(Boolean(data));
      });
    return () => {
      active = false;
    };
  }, [session?.user.id, session?.access_token]);

  const value = { session, user: session?.user ?? null, loading, isAdmin };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextType {
  return useContext(SessionContext);
}
