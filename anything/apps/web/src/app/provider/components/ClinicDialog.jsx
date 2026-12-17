import { useEffect } from "react";
import { AlertCircle } from "lucide-react";

/** A small form over the page, closed with Escape. */
export function ClinicDialog({ title, onSubmit, onClose, children }) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B241B]/40 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={onSubmit}
        className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-sm text-[#3B241B]"
      >
        <h2 className="text-lg font-bold">{title}</h2>
        {children}
      </form>
    </div>
  );
}

/** The "!" of an incomplete record, with what it lacks. */
export const Missing = ({ children }) => (
  <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF1E2] px-2.5 py-0.5 text-xs font-semibold text-[#B75D32]">
    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
    {children}
  </span>
);

/** Shows only the incomplete ones. */
export const MissingFilter = ({ on, onChange, children }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={() => onChange(!on)}
    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold ${
      on ? "bg-[#3B241B] text-[#FFF7EF]" : "bg-[#FFF1E2] text-[#B75D32]"
    }`}
  >
    <AlertCircle className="h-4 w-4" />
    {children}
  </button>
);
