import { StepPage } from "@/components/bom/step-page";
import MechanicalSection from "../_sections/mechanical";
import { openRevision, stepTitle } from "../_sections/guard";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return stepTitle((await params).id, "Mechanical parts");
}

/** Step 4 (optional): screws, standoffs and parts the files do not place, marked on the board by hand (Phase 67). */
export default async function MechanicalStepPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await openRevision(id);
  return <StepPage step="mechanical" sections={{ mechanical: <MechanicalSection id={id} /> }} />;
}
