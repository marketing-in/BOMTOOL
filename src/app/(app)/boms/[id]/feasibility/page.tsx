import { StepPage } from "@/components/bom/step-page";
import EstimateSection from "../_sections/estimate";
import { openRevision, stepTitle } from "../_sections/guard";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return stepTitle((await params).id, "Estimate");
}

/** Step 7: can we build it, what it takes and what a board costs. */
export default async function EstimateStepPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ qty?: string }> }) {
  const { id } = await params;
  await openRevision(id);
  const sp = await searchParams;
  return <StepPage step="estimate" sections={{ feasibility: <EstimateSection id={id} searchParams={sp} /> }} />;
}
