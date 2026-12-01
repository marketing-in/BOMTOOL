import { redirect } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";

/** Paste & joints is a section of step 4, Line possible: this address opens it there. */
export default async function Moved({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(sectionHref((await params).id, "paste", await searchParams));
}
