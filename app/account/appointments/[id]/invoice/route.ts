import { documentRoute } from "@/server/booking/document-routes";

// FR-C10b / UC-10: the customer's own invoice as a PDF.
export const GET = documentRoute("invoice", "customer");
