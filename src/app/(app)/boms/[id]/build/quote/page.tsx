import { redirect } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";

/** The customer quotation was removed (Phase 53): its old address opens the estimate. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  redirect(sectionHref((await params).id, "feasibility"));
}
