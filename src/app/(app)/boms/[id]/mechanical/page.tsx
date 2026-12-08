import { redirect } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";

/** Mechanical parts is a section of step 6, Components (Phase 83): this address opens it there. */
export default async function Moved({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(sectionHref((await params).id, "mechanical", await searchParams));
}
