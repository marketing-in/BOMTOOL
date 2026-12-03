"use client";

import { RefreshCw, RotateCcw } from "lucide-react";

/**
 * What a page shows when it fails, inside the app's frame. The usual cause on this server is an update: the app builds
 * a new version in the background and switches to it, and a page opened before can ask for what the new version does
 * not have. Reloading the page fixes that; "Try again" re-renders it as it is.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto mt-16 max-w-lg rounded-2xl border bg-card p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold tracking-tight">This page could not finish</h1>
      <p className="mt-2 text-sm text-pretty text-muted-foreground">
        If the app was updated a moment ago, reloading the page fixes it. Nothing you saved is lost.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-10 items-center gap-2 rounded-md bg-foreground px-4 text-sm font-semibold text-background outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <RefreshCw className="size-4" aria-hidden /> Reload the page
        </button>
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 items-center gap-2 rounded-md border bg-card px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RotateCcw className="size-4" aria-hidden /> Try again
        </button>
      </div>
      {error.digest ? <p className="num mt-6 text-xs text-muted-foreground">Reference {error.digest}</p> : null}
    </div>
  );
}
