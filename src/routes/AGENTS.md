# src/routes rules
- Everyday store lists/selectors use src/lib/active-stores.ts on the caller's existing query; account closure history and admin audit reads remain unfiltered. Why: hide closed probe stores without erasing evidence or changing access permissions.
- Any route whose `loader` or `beforeLoad` reads the browser Supabase session must set `ssr: false` (as `_authenticated.admin.tsx` does). Why: the server render has no session, so the guard's redirect fires and an address-bar open or refresh of that page bounces the user to Overview instead of the page they asked for.
