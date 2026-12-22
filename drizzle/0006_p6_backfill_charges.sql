-- Review F-1: deposits captured by the stand-in provider before Phase 6 have no charge record,
-- so it could not refund them. Add one for each captured checkout (data only; no schema change).
INSERT INTO "fake_provider_events" ("kind", "amount_cents", "ref", "card_brand", "card_last4", "description", "created_at")
SELECT 'charge', s."amount_cents", 'pi_test_' || substr(s."id", 9), s."card_brand", s."card_last4", s."description", coalesce(s."captured_at", s."created_at")
FROM "fake_provider_sessions" s
WHERE s."status" = 'captured' AND s."amount_cents" > 0
  AND NOT EXISTS (SELECT 1 FROM "fake_provider_events" e WHERE e."kind" = 'charge' AND e."ref" = 'pi_test_' || substr(s."id", 9));
