import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

/** Last-resort guard: render the error instead of a blank white page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center bg-slate-50 px-4">
          <div className="max-w-lg rounded-lg border border-red-200 bg-white p-6 shadow-sm">
            <h1 className="text-base font-semibold text-red-700">Something broke</h1>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-slate-600">
              {this.state.error.message}
            </pre>
            <button
              className="mt-4 rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
