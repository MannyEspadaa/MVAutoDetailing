import { documentRoute } from "@/server/booking/document-routes";

// FR-A9: the admin's copy of a booking's receipt.
export const GET = documentRoute("receipt", "admin");
