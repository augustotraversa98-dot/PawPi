import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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

function useClinicMutation(providerId, mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    // An import also changes the clinic's records and Reservas.
    onSettled: () =>
      Promise.all(
        ["clinic-clients", "clinic-imports", "clinic-patients", "clinic-appointments"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, String(providerId)] }),
        ),
      ),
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

/** Upload to the clinic's private storage, then read it. Nothing is saved in the client file yet. */
export const useReadImport = (providerId) =>
  useClinicMutation(providerId, async ({ file, onStep }) => {
    onStep("uploading");
    const form = new FormData();
    form.append("file", file);
    form.append("visibility", "private");
    form.append("providerId", String(providerId));
    const { key, mimeType } = await call("/api/upload", "POST", form);
    onStep("reading");
    return await call(`${base(providerId)}/imports`, "POST", { key, filename: file.name, mimeType });
  });

/** The vet says which column is which; the server reads every row again from what it kept of the file. */
export const useMapImport = (providerId) =>
  useClinicMutation(providerId, ({ importId, mapping }) =>
    call(`${base(providerId)}/imports/${importId}`, "PATCH", { mapping }),
  );

/** The server saves a batch per call and says how many rows are left; carry on until none are. */
export const useCommitImport = (providerId) =>
  useClinicMutation(providerId, async ({ importId, onRemaining }) => {
    let last = Infinity;
    for (;;) {
      const answer = await call(`${base(providerId)}/imports/${importId}/commit`, "POST", {});
      if (answer.done || answer.remaining >= last) return answer;
      last = answer.remaining;
      onRemaining(last);
    }
  });

export const useUndoImport = (providerId) =>
  useClinicMutation(providerId, (importId) => call(`${base(providerId)}/imports/${importId}/undo`, "POST", {}));

/** The files this clinic brought, newest first: what each one added, and how many of its rows were left out. */
export const useImports = (providerId) =>
  useQuery({
    queryKey: ["clinic-imports", String(providerId)],
    queryFn: async () => (await call(`${base(providerId)}/imports`)).imports,
    retry: false,
  });

const rowsKey = (providerId, importId) => ["clinic-import-rows", String(providerId), importId];

/** The rows an import left out, and for a row that fits two pets, the ones to choose from. */
export const useFailedRows = (providerId, importId) =>
  useQuery({
    queryKey: rowsKey(providerId, importId),
    queryFn: () => call(`${base(providerId)}/imports/${importId}/rows`),
    retry: false,
  });

export function useSettleRow(providerId, importId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (choice) => call(`${base(providerId)}/imports/${importId}/rows`, "POST", choice),
    onSettled: () =>
      Promise.all(
        [rowsKey(providerId, importId), ["clinic-imports", String(providerId)]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
