"use client";

/**
 * Last resort when the root layout itself fails. It replaces the whole
 * document, so it can't rely on the app's stylesheet.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#d5d8db", color: "#0b0b0b", font: "15px/1.55 system-ui, sans-serif" }}>
        <main style={{ maxWidth: 420, padding: "2rem", border: "1px solid #85898e", background: "#e2e4e6" }}>
          <h1 style={{ margin: "0 0 0.5rem", fontSize: "1.4rem", textTransform: "uppercase" }}>OpenHarness hit an error</h1>
          <p style={{ margin: "0 0 1.2rem" }}>Nothing you saved is lost. Reload to try again.</p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ font: "inherit", fontWeight: 600, padding: "0.6rem 1rem", border: "1px solid #0b0b0b", background: "#0b0b0b", color: "#f4f4f4", cursor: "pointer" }}
          >
            Try again
          </button>
          {error.digest ? <p style={{ marginTop: "1rem", fontSize: "0.8rem", color: "#5b5f64" }}>Reference {error.digest}</p> : null}
        </main>
      </body>
    </html>
  );
}
