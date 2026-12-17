import { useId, useState } from "react";
import { Info } from "lucide-react";

const WIDTH = 256;

/** The small "i" that explains a word: on hover, on focus, or on a tap. Placed on the screen, so no table cuts it. */
export default function InfoTip({ label, children }) {
  const id = useId();
  const [at, setAt] = useState(null);
  const show = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    setAt({ top: box.bottom + 6, left: Math.max(8, Math.min(box.left - 16, window.innerWidth - WIDTH - 8)) });
  };
  const hide = () => setAt(null);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-describedby={at ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        className="ml-1 inline-flex rounded-full p-0.5 align-middle text-[#7A6254] hover:text-[#B75D32]"
      >
        <Info className="h-4 w-4" />
      </button>
      {at ? (
        <span
          id={id}
          role="tooltip"
          style={{ ...at, width: WIDTH }}
          className="fixed z-50 rounded-xl bg-[#3B241B] px-3 py-2 text-xs font-normal leading-snug text-[#FFF7EF] shadow-lg"
        >
          {children}
        </span>
      ) : null}
    </>
  );
}
