// Small, offline readings of what someone just said in a voice conversation (no AI call, no cost):
//   • doneReply: the answer to "¿Algo más?" means "no, that's all" ("no", "nada más", "eso es todo", "that's it").
//   • endsWithDone: a turn that ENDS with "...y eso es todo" / "...that's all": the rest is kept, the conversation moves on.
//   • endsWithSend: a voice note that ends with "enviar" / "mandalo" / "send it": the rest is kept and sent.
// Accents, punctuation and case do not matter.

const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[¡!¿?.,;:…"“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const DONE = [
  "no",
  "nop",
  "nope",
  "no gracias",
  "no nada mas",
  "no eso es todo",
  "no es todo",
  "nada",
  "nada mas",
  "eso es todo",
  "es todo",
  "eso seria todo",
  "eso nomas",
  "nada mas gracias",
  "listo",
  "ya esta",
  "ya",
  "eso",
  "no thanks",
  "no thank you",
  "nothing",
  "nothing else",
  "that's it",
  "thats it",
  "that's all",
  "thats all",
  "that is all",
  "done",
  "i'm done",
  "im done",
  "no that's it",
  "no that's all",
];
const DONE_SET = new Set(DONE.map(fold));

/** "No, eso es todo." → true. Empty → true (nothing more was said). */
export function doneReply(said) {
  const f = fold(said);
  return f === "" || DONE_SET.has(f);
}

const DONE_TAIL = /(?:^|[\s,.;])(?:y\s+)?(?:eso es todo|eso seria todo|nada mas|that's all|thats all|that's it|thats it|and that's it|and that's all)[\s.!]*$/i;
const SEND_TAIL = /(?:^|[\s,.;])(?:enviar|envialo|envíalo|enviá|envia|mandalo|mándalo|mandá|manda|send it|send)[\s.!]*$/i;

const strip = (text, re) => {
  const raw = String(text || "");
  const m = raw.match(re);
  if (!m) return null;
  return raw.slice(0, m.index).replace(/[\s,;]+$/, "").trim();
};

/** "Mango comió y eso es todo." → "Mango comió" ; no such ending → null. */
export function endsWithDone(text) {
  return strip(text, DONE_TAIL);
}

/** "Mango comió, enviar." → "Mango comió" ; no such ending → null. */
export function endsWithSend(text) {
  return strip(text, SEND_TAIL);
}

/** The words a take added after `base` (the take writes base + " " + new words). */
export function newWords(full, base) {
  const f = String(full || "").trim();
  const b = String(base || "").trim();
  if (!b) return f;
  return f.startsWith(b) ? f.slice(b.length).trim() : f;
}
