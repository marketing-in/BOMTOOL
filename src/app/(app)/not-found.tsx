import Link from "next/link";
import { ArrowLeft, FileSpreadsheet, Home } from "lucide-react";

export const metadata = { title: "Page not found" };

/**
 * A wrong address, shown inside the app's frame with a way back (Phase 85, D-33): before, a mistyped address under a
 * BoM gave the framework's bare white page, with no menu.
 */
export default function PageNotFound() {
  const link = "inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-2xl border bg-card p-8 text-center shadow-sm">
      <p className="num text-sm text-muted-foreground">404</p>
      <h1 className="mt-1 text-xl font-semibold tracking-tight">There is no page at this address</h1>
      <p className="mt-2 text-sm text-pretty text-muted-foreground">The address may be mistyped, or the BoM it belonged to was removed. Nothing you saved is lost.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link href="/boms" className={`${link} bg-primary font-semibold text-primary-foreground hover:bg-primary/90`}>
          <FileSpreadsheet className="size-4" aria-hidden /> All BoMs
        </Link>
        <Link href="/" className={`${link} border bg-card font-medium hover:bg-muted`}>
          <Home className="size-4" aria-hidden /> Home
        </Link>
      </div>
      <p className="mt-6 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> Or use the browser&apos;s back button.
      </p>
    </div>
  );
}
