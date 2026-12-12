-- Plan catalogue (PRD section 12). Prices are hypotheses, stored in paise.
-- Entitlements never gate security, data export, resident records or the
-- maintenance trail: only capacity and the advanced finance/reporting surface.

INSERT INTO plans (code, name, price_paise, bed_quota, property_quota, blurb, features, is_quote_only, sort_order)
VALUES
  ('free', 'Free', 0, 10, 1,
   'For a single small property getting its records in order.',
   '["core_records","rent_tracking","maintenance","exports"]'::jsonb, false, 1),

  ('starter', 'Starter', 39900, 50, 1,
   'One property, billing and the resident portal switched on.',
   '["core_records","rent_tracking","maintenance","exports","billing","resident_portal","online_payments"]'::jsonb, false, 2),

  ('professional', 'Professional', 99900, 200, 3,
   'Up to three properties with staff roles and utility billing.',
   '["core_records","rent_tracking","maintenance","exports","billing","resident_portal","online_payments","staff_roles","utility_billing","reporting"]'::jsonb, false, 3),

  ('business', 'Business', 249900, 750, 10,
   'Portfolio reporting and settlement approvals across ten properties.',
   '["core_records","rent_tracking","maintenance","exports","billing","resident_portal","online_payments","staff_roles","utility_billing","reporting","portfolio_reports","approvals","priority_support"]'::jsonb, false, 4),

  ('institutional', 'Institutional', 0, 100000, 100,
   'Per-bed agreement for campuses, with onboarding and an SLA.',
   '["core_records","rent_tracking","maintenance","exports","billing","resident_portal","online_payments","staff_roles","utility_billing","reporting","portfolio_reports","approvals","priority_support","integrations","training"]'::jsonb, true, 5);
