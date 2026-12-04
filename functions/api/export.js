import { handlePaidExport } from "../../src/http.mjs";

export async function onRequest(context) {
  return handlePaidExport(context);
}
