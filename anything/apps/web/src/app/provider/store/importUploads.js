import { create } from "zustand";
import { call } from "../hooks/useClinicClients";
import { sortFiles } from "../lib/importFiles";

// The files on their way up, kept outside any screen: going from Clientes to Mensajes does not stop them. Once a file is
// up the server does the rest (api/utils/clinicImportRun.js); only until then does this tab have to stay open.
//   uploads  [{ id, providerId, file, error }]   one at a time, in order; one that failed waits to be tried again
//   left     { providerId, files: [{ name, why }] }   what was dropped and we cannot read
//   busy     ids of the imports seen being read or saved, to say so once when they end

const warn = (event) => event.preventDefault();
let next = 1;
let working = false;

export const useImportUploads = create(() => ({ uploads: [], left: null, busy: {} }));
const set = useImportUploads.setState;
const change = (id, values) =>
  set(({ uploads }) => ({ uploads: uploads.map((one) => (one.id === id ? { ...one, ...values } : one)) }));
export const dropUpload = (id) => set(({ uploads }) => ({ uploads: uploads.filter((one) => one.id !== id) }));
export const clearLeft = () => set({ left: null });

async function upload({ providerId, file }) {
  const form = new FormData();
  form.append("file", file);
  form.append("visibility", "private");
  form.append("providerId", String(providerId));
  const { key } = await call("/api/upload", "POST", form);
  await call(`/api/providers/${providerId}/clinic/imports`, "POST", { key, filename: file.name });
}

async function work(onUp) {
  if (working) return;
  working = true;
  window.addEventListener("beforeunload", warn);
  for (;;) {
    const one = useImportUploads.getState().uploads.find(({ error }) => !error);
    if (!one) break;
    try {
      await upload(one);
      await onUp(); // the list has it before it leaves this one
      dropUpload(one.id);
    } catch (error) {
      change(one.id, { error });
    }
  }
  window.removeEventListener("beforeunload", warn);
  working = false;
}

/** `onUp` runs after each file is in the server's hands. */
export async function uploadFiles(providerId, dropped, onUp) {
  const { files, left } = await sortFiles(dropped);
  set(({ uploads }) => ({
    left: left.length > 0 ? { providerId, files: left } : null,
    uploads: [...uploads, ...files.map((file) => ({ id: (next += 1), providerId, file, error: null }))],
  }));
  await work(onUp);
}

export function retryUpload(id, onUp) {
  change(id, { error: null });
  return work(onUp);
}
