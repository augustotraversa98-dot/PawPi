import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { retryUpload, uploadFiles, useImportUploads } from "../store/importUploads";

// The clinic's client file in the panel: the list with each invitation's state, sending and cancelling invitations, and
// importing a file from another system.

export async function call(url, method = "GET", body) {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(url, {
    method,
    ...(body === undefined ? {} : isForm ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  // No message when the server sent none: the screen then shows its own words (serverErrorMessage).
  const error = new Error(typeof data?.error === "string" ? data.error : "");
  error.status = res.status;
  error.code = data?.code;
  throw error;
}

const base = (providerId) => `/api/providers/${providerId}/clinic`;
const importsKey = (providerId) => ["clinic-imports", String(providerId)];
const listKey = (providerId) => ["clinic-clients", String(providerId)];

export function useClinicClients(providerId, q) {
  return useInfiniteQuery({
    queryKey: [...listKey(providerId), q],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      call(`${base(providerId)}/invites?${new URLSearchParams({ q, offset: String(pageParam) })}`),
    getNextPageParam: (last, pages) => (last.more ? pages.reduce((n, page) => n + page.clients.length, 0) : undefined),
    retry: false,
  });
}

// An import also changes the clinic's records and Reservas.
const refresh = (queryClient, providerId) =>
  Promise.all(
    ["clinic-clients", "clinic-imports", "clinic-patients", "clinic-appointments"].map((key) =>
      queryClient.invalidateQueries({ queryKey: [key, String(providerId)] }),
    ),
  );

function useClinicMutation(providerId, mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => refresh(queryClient, providerId),
  });
}

/** Saves the email first when it changed, so the invitation goes to what the vet sees on screen. */
export const useInviteClient = (providerId) =>
  useClinicMutation(providerId, async ({ client, email }) => {
    const url = `${base(providerId)}/clients/${client.id}`;
    if (email !== (client.email ?? "")) await call(url, "PATCH", { email });
    return await call(`${url}/invite`, "POST", { petsChecked: true });
  });

export const useCancelInvite = (providerId) =>
  useClinicMutation(providerId, (clientId) => call(`${base(providerId)}/clients/${clientId}/invite`, "DELETE"));

/** Choose or drop files: they go up one after another, and the server reads them. */
export function useUploadFiles(providerId) {
  const queryClient = useQueryClient();
  const onUp = () => queryClient.invalidateQueries({ queryKey: importsKey(providerId) });
  return {
    add: (files) => uploadFiles(providerId, files, onUp),
    retry: (id) => retryUpload(id, onUp),
  };
}

/** The vet says which column is which; the server reads every row again from what it kept of the file. */
export const useMapImport = (providerId) =>
  useClinicMutation(providerId, ({ importId, mapping }) =>
    call(`${base(providerId)}/imports/${importId}`, "PATCH", { mapping }),
  );

/** Yes to these files, in the order they have to be saved: the server does it, with or without this page. */
export const useCommitImports = (providerId) =>
  useClinicMutation(providerId, async (imports) => {
    for (const { id } of [...imports].sort((x, y) => x.rank - y.rank || x.id - y.id)) {
      await call(`${base(providerId)}/imports/${id}/commit`, "POST", {});
    }
  });

/** Forget a file nothing was saved of. */
export const useDiscardImport = (providerId) =>
  useClinicMutation(providerId, (importId) => call(`${base(providerId)}/imports/${importId}`, "DELETE"));

export const useUndoImport = (providerId) =>
  useClinicMutation(providerId, (importId) => call(`${base(providerId)}/imports/${importId}/undo`, "POST", {}));

export const isBusy = (one) => ["parsing", "committing"].includes(one.status);

/**
 * The files this clinic brought, newest first: what each one adds, how far it is, how many of its rows were left out.
 * Asked again every two seconds while one is being read or saved, and always when a screen that shows it opens.
 */
export const useImports = (providerId, { enabled = true } = {}) =>
  useQuery({
    queryKey: importsKey(providerId),
    queryFn: async () => (await call(`${base(providerId)}/imports`)).imports ?? [],
    enabled,
    retry: false,
    refetchOnMount: "always",
    refetchInterval: ({ state }) => (state.data?.some(isBusy) ? 2000 : false),
  });

/** Says when a file ends, on whatever screen the vet is, and refreshes what it changed. */
export function useImportEnds(providerId, imports, onEnd) {
  const queryClient = useQueryClient();
  useEffect(() => {
    const { busy } = useImportUploads.getState();
    const ended = (imports ?? []).filter((one) => busy[one.id] && !isBusy(one));
    const now = Object.fromEntries((imports ?? []).filter(isBusy).map((one) => [one.id, one.status]));
    if (ended.length === 0 && Object.keys(now).every((id) => busy[id] === now[id])) return;
    useImportUploads.setState({ busy: now });
    const saved = ended.filter((one) => busy[one.id] === "committing"); // i18n-ok: stored value
    if (saved.length === 0) return;
    refresh(queryClient, providerId);
    saved.forEach(onEnd);
  });
}

const rowsKey = (providerId, importId) => ["clinic-import-rows", String(providerId), importId];

/** The rows an import left out, and for a row that fits two pets, the ones to choose from. */
export const useFailedRows = (providerId, importId) =>
  useQuery({
    queryKey: rowsKey(providerId, importId),
    queryFn: () => call(`${base(providerId)}/imports/${importId}/rows`),
    retry: false,
  });

/** The rows of a file not yet saved that have something to check, with the cells the file wrote. */
export const useDoubtedRows = (providerId, importId, enabled) =>
  useQuery({
    queryKey: [...rowsKey(providerId, importId), "doubts"],
    queryFn: () => call(`${base(providerId)}/imports/${importId}/rows?doubts=1`),
    enabled: Boolean(enabled),
    retry: false,
  });

/** A cell corrected where the vet is reading it. The whole file is read again from what its lines said. */
export function useFixCell(providerId, importId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, raw }) => call(`${base(providerId)}/imports/${importId}/rows`, "PATCH", { row_id: rowId, raw }),
    onSettled: () =>
      Promise.all(
        [[...rowsKey(providerId, importId), "doubts"], importsKey(providerId)].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

export function useSettleRow(providerId, importId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (choice) => call(`${base(providerId)}/imports/${importId}/rows`, "POST", choice),
    onSettled: () =>
      Promise.all(
        [rowsKey(providerId, importId), importsKey(providerId)].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
