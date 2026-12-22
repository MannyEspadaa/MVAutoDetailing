import { documentRoute } from "@/server/booking/document-routes";

// FR-A9 / TC-040 s4: the admin's copy of a booking's invoice.
export const GET = documentRoute("invoice", "admin");
