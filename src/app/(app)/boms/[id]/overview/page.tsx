import { StepPage } from "@/components/bom/step-page";
import OverviewSection from "../_sections/overview";
import { openRevision, stepTitle } from "../_sections/guard";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return stepTitle((await params).id, "Overview");
}

/** Step 8: the whole job on one page — every step's result, the price and the time, and what is still open (Phase 88). */
export default async function OverviewStepPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await openRevision(id);
  return <StepPage step="overview" sections={{ overview: <OverviewSection id={id} /> }} />;
}
