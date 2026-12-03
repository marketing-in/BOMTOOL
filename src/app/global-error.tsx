"use client";

/**
 * The last resort, when even the app's frame fails: a plain page (no styles can be relied on here) that offers to
 * reload. The usual cause is an update the open page did not see; a reload fixes it.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#fafaf9", color: "#1a1a18", display: "grid", placeItems: "center", minHeight: "100dvh" }}>
        <div role="alert" style={{ maxWidth: 440, padding: 32, textAlign: "center" }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>The app could not finish loading</h1>
          <p style={{ color: "#6b6b66", fontSize: 14, lineHeight: 1.5 }}>If it was updated a moment ago, reloading the page fixes it. Nothing you saved is lost.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 12, height: 40, padding: "0 18px", borderRadius: 8, border: 0, background: "#1a1a18", color: "#fafaf9", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
            Reload the page
          </button>
          {error.digest ? <p style={{ color: "#8a8a84", fontSize: 12, marginTop: 20 }}>Reference {error.digest}</p> : null}
        </div>
      </body>
    </html>
  );
}
