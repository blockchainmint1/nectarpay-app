DROP POLICY IF EXISTS "Admins read give sale reports" ON public.give_sale_reports;
CREATE POLICY "Admins read give sale reports" ON public.give_sale_reports
  FOR SELECT TO authenticated USING ((select public.has_role((select auth.uid()), 'admin')));