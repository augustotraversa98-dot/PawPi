// Pure, no imports: shared by the push copy (ownerNotifications.js) and the older-build sentence
// (notificationLegacyTypes.js).
// The moderator's one-tap answers (utils/reportOutcome REMOVE_PRESETS / KEEP_PRESETS; same text as the app's
// reportNotif.preset.*). Wording follows Meta's report updates: plain, thankful, never harsh.
export const REPORT_PRESET_COPY = {
  en: {
    removed_not_a_pet: "PawPi is for pets, and we couldn't see one in it.",
    removed_against_rules: "Content like this isn't allowed on PawPi.",
    removed_spam: "It looked like spam or a scam.",
    removed_repeat: "We've also taken action on the account.",
    kept_pet_visible: "We could see a pet in it.",
    kept_within_rules: "We know this may be disappointing. You can always block or unfollow the account.",
    kept_watching: "We'll keep an eye on the account.",
  },
  es: {
    removed_not_a_pet: "PawPi es para mascotas y no pudimos ver una.",
    removed_against_rules: "Este tipo de contenido no está permitido en PawPi.",
    removed_spam: "Parecía spam o una estafa.",
    removed_repeat: "También tomamos medidas sobre la cuenta.",
    kept_pet_visible: "Pudimos ver una mascota.",
    kept_within_rules: "Sabemos que puede ser decepcionante. Siempre podés bloquear o dejar de seguir la cuenta.",
    kept_watching: "Vamos a seguir de cerca la cuenta.",
  },
};
