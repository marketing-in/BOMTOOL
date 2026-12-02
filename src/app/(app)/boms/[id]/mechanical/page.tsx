import { redirect } from "next/navigation";
import { sectionHref } from "@/lib/bom/workflow";

/** Mechanical parts live on the footprint step's page: this address opens them there. */
export default async function Moved({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(sectionHref((await params).id, "mechanical", await searchParams));
}
