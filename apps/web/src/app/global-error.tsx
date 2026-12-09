"use client";

/**
 * Last resort when the root layout itself fails. It replaces the whole
 * document, so it can't rely on the app's stylesheet.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#ffffff", color: "#161616", font: "14px/20px \"IBM Plex Sans\", system-ui, sans-serif" }}>
        <main style={{ maxWidth: 420, padding: "2rem", borderLeft: "3px solid #161616", background: "#f4f4f4" }}>
          <h1 style={{ margin: "0 0 0.5rem", fontSize: "2rem", lineHeight: "2.5rem", fontWeight: 400 }}>OpenHarness hit an error</h1>
          <p style={{ margin: "0 0 1.2rem" }}>Nothing you saved is lost. Reload to try again.</p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ font: "inherit", fontWeight: 400, padding: "14px 63px 14px 15px", border: 0, background: "#161616", color: "#ffffff", cursor: "pointer" }}
          >
            Try again
          </button>
          {error.digest ? <p style={{ marginTop: "1rem", fontSize: "0.8rem", color: "#6f6f6f" }}>Reference {error.digest}</p> : null}
        </main>
      </body>
    </html>
  );
}
