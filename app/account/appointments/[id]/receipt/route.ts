import { documentRoute } from "@/server/booking/document-routes";

// FR-C10b / UC-10: the customer's own receipt as a PDF.
export const GET = documentRoute("receipt", "customer");
