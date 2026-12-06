# App Store — "What's New" for v1.0.7

**Status: DRAFT for the owner to review. Nothing is submitted or published.** Paste into App Store Connect → version 1.0.7 →
"What's New in This Version" (English U.S.) and the Spanish localization. Limit 4000 characters; each text is well under 1000.
Style: plain language, no internal terms. Earlier notes: [`app-store-whats-new-1.0.5.md`](app-store-whats-new-1.0.5.md).
Release doc (delta, commands, TestFlight checklist): [`release-1.0.7.md`](release-1.0.7.md).

## What this is based on (only what changed since v1.0.6 / build 39, `349e935f`, through #893)

| Bullet | PRs |
|---|---|
| Faster start after adding a dog | #1001, #1002 |
| Reminder notifications name the dog | #999 |
| Settings shows the email + Change password | #1000 |
| Routine item deletes stick; date pickers no longer open on 1969 | #915, #914 |
| Forms ask before discarding | #951, #958, #962, #965, #969 and others |
| No double opens; notification taps land where you act | #970, #974 |
| Better Spanish; text fits with large font sizes | #944, #966, #972, #986, #991, #994, #995, #998 and others |
| Better VoiceOver support | #918, #989 |
| Photos upload faster | #989 (picked photos downscaled before upload) |
| Safer video consultations and links | #989 |
| Crash fixes (Reminders & routines, business pages, Events "+") | #943, #960, #969, #912 |

Left OUT on purpose: Android-only fixes, internal changes, admin console, and the security detail of #989 (described only as "safer").

---

## English (en-US)

```
Version 1.0.7 — a big round of fixes and a smoother start.

• A faster start: after you add your dog, choose what you want to focus on and set up reminders, vaccines and health history in a few taps.
• Reminder notifications now say which dog they're for.
• Settings shows the email you're signed in with, and you can change your password from there.
• Routines: deleting an item inside a routine now sticks, and date pickers no longer jump to 1969.
• Forms ask before throwing away what you typed.
• A quick double tap no longer opens the same screen twice, and tapping a notification takes you straight to where you can act on it.
• Better Spanish throughout the app, and text fits better with large font sizes.
• Better VoiceOver support.
• Photos upload faster.
• Safer video consultations and links.
• Fixed crashes in Reminders & routines, business pages and Events, plus many smaller fixes.

Thanks for all your feedback — keep it coming at support@pawpi.info.
```

## Español (es-AR)

```
Versión 1.0.7: muchos arreglos y un comienzo más simple.

• Un comienzo más rápido: después de agregar a tu perro, elegí en qué querés enfocarte y configurá recordatorios, vacunas e historia clínica en pocos toques.
• Las notificaciones de recordatorios ahora dicen para qué perro son.
• En Ajustes ves el email con el que iniciaste sesión y podés cambiar tu contraseña desde ahí.
• Rutinas: borrar un ítem dentro de una rutina ahora queda guardado, y los calendarios ya no se abren en 1969.
• Los formularios preguntan antes de descartar lo que escribiste.
• Un doble toque rápido ya no abre la misma pantalla dos veces, y al tocar una notificación vas directo a donde podés responderla.
• Mejor español en toda la app, y el texto entra mejor con letra grande.
• Mejor soporte para VoiceOver.
• Las fotos se suben más rápido.
• Videoconsultas y enlaces más seguros.
• Corregimos cierres inesperados en Recordatorios y rutinas, páginas de negocios y Eventos, y muchos detalles más.

Gracias por tus comentarios: seguí escribiéndonos a support@pawpi.info.
```

## Checks before pasting
- [ ] Every bullet is true for the binary you submit — TestFlight checklist in [`release-1.0.7.md`](release-1.0.7.md) §5.
- [ ] If the onboarding check failed, delete the first bullet. If Change password failed, delete the Settings bullet.
- [ ] If notification pushes don't show the dog's name on the iPhone, delete the second bullet.
