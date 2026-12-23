// Social sign-in, straight through this app's own sign-in service.
// Keeps the call shape the sign-in screens already use.

import { supabase } from "../supabase/client";

type SignInOptions = {
  redirect_uri?: string;
  extraParams?: Record<string, string>;
};

export const lovable = {
  auth: {
    signInWithOAuth: async (provider: "google", opts?: SignInOptions) => {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: opts?.redirect_uri, queryParams: opts?.extraParams },
      });
      // On success the browser leaves for the provider and returns signed in.
      return error ? { error, redirected: false as const } : { error: null, redirected: true as const };
    },
  },
};
