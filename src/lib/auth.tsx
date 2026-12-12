import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { api, type Me } from "./api";

interface AuthState {
  session: Session | null;
  me: Me | null;
  ready: boolean;
  isManager: boolean;
  signOut: () => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setChecked(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const uid = session?.user.id;
  const me = useQuery({ queryKey: ["me", uid], queryFn: api.me, enabled: !!uid, staleTime: 60_000 });

  const value: AuthState = {
    session,
    me: me.data ?? null,
    ready: checked && (!uid || !me.isLoading),
    isManager: me.data?.is_active === true && (me.data.role === "owner" || me.data.role === "admin"),
    signOut: async () => { await supabase.auth.signOut(); qc.clear(); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}

/** The signed-in, approved person. Only use under the signed-in routes. */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error("useMe without a signed-in person");
  return me;
}
