import { Link } from "react-router";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { isBusy, useImportEnds, useImports } from "../hooks/useClinicClients";
import { useImportUploads } from "../store/importUploads";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, plural } from "../i18n/lib/format";
import { COLORS } from "../lib/colors";

// On every page of a vet's panel: files are still being brought, and the clinic can go on working. Says when each one ends.
// `quiet` on Clientes, which shows the same in full.
export default function ImportProgress({ providerId, quiet }) {
  const { t, lang } = useProviderCopy(clientsCopy);
  const i = t.importer;
  const imports = useImports(providerId).data;
  const uploading = useImportUploads((state) => state.uploads).filter((one) => one.providerId === providerId && !one.error).length;
  useImportEnds(providerId, imports, (one) => {
    if (one.error === "save_stopped") toast.error(fill(i.stopped, { file: one.filename }));
    else
      toast.success(
        [fill(i.done, { file: one.filename }), one.left_out > 0 ? plural(i.leftOut, one.left_out, lang) : null].filter(Boolean).join(" "),
      );
  });
  const working = (imports ?? []).filter(isBusy).length;
  if (quiet || uploading + working === 0) return null;
  return (
    <Link
      to="/provider/clients"
      role="status"
      className="flex items-center gap-2 border-b border-[#FFD9B3] bg-[#FFF1E2] px-4 py-2 text-sm font-semibold text-[#3B241B] md:px-8"
    >
      <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: COLORS.coral }} />
      {`${plural(i.bar, uploading + working, lang)} ${uploading > 0 ? i.keepOpen : i.goOn}`}
    </Link>
  );
}
