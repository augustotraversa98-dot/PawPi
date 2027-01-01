# PawPi Privacy Policy

<!--
  Canonical source: anything/apps/web/src/content/legal/privacy.en.md (served at https://www.pawpi.info/privacy).
  This file mirrors that body verbatim - edit the web file first, then copy it here. Keep the "Last updated"
  date in step with PRIVACY_VERSION (anything/apps/web/src/constants/legal.js) per the note there.
  Internal note, not rendered: counsel review of the legal-bases, international-transfer and governing-law
  wording is still pending.
-->

**Last updated:** December 14, 2026

This Privacy Policy explains how Tanquetats 2022 ("PawPi," "we," "us") collects, uses, and
shares information when you use the PawPi mobile app and related services (the "Service"). PawPi is
an all-in-one app for dog owners: a social feed, dog profiles, health tracking, reminders, vet
records, training, community, adoption, and a marketplace of pet services and products.

If you do not agree with this Policy, please do not use the Service.

## 1. Who is responsible for your data

The data controller is:

- **Tanquetats 2022**
- NIF/CIF: B10579803
- Calle Torrente 18 26, 46014 Valencia, Spain
- Contact: **support@pawpi.info**

## 2. Information we collect

We collect only what the app needs to work. Specifically:

**Information you provide**

- **Account information** — your email address and name (or display name) when you sign up, your
  username, an optional avatar, your role (pet owner / business / shelter), and your language and
  time-zone preferences. If you use Sign in with Apple or Google, we receive the basic profile
  information those services share (name and email, subject to your choices, including Apple's
  private-relay email). Passwords are stored only as salted hashes (argon2); we never store or see
  your plaintext password.
- **Pet profiles** — information you enter about your dogs: name, handle, breed, age, birthday,
  gotcha/adoption date, gender, weight, photos, life-stage, and notes. If you opt in to leaderboards,
  a **coarse area label** you choose (never your precise coordinates).
- **Health and medical content** — information you choose to record: weight and wellness logs, photo
  checks, walk logs (including duration/distance and, if you enter it, a route or location note),
  medications, vaccinations, allergies, known conditions, microchip id, spay/neuter status, your
  vet's and clinic's name/phone/email, an emergency contact's name and phone, insurance provider and
  policy number, vet notes, lab results, surgeries, documents you upload, prescriptions/refills, and
  reminders/routines. **This is sensitive information about your pet (and, where you enter them, your
  own emergency and insurance details); you provide it for your own tracking and care.**
- **Social content** — posts, captions, photos and videos, comments ("barks"), likes ("paws"),
  follows, pet friendships, forum threads and comments, events and RSVPs, and lost-and-found reports.
- **Marketplace, booking and caregiver content** — bookings, messages with service providers and
  other owners, reviews, adoption applications (including your answers to a shelter's questions),
  insurance leads/applications, prescription/refill requests, and the family members or caregivers
  you invite (and the access scope you grant them).
- **Support communications** — anything you send us when you contact support.
- **Clinic import data** — if you are a veterinary business and you import client records from your
  previous practice-management system, we store the uploaded file and the rows it contains (names,
  species, breeds, dates, medical history text and other fields present in the file) in your clinic
  file. The import is under your control: you review and confirm each import before anything is
  written into client records, and you can undo it.
- **Messages from someone who found your dog**: if a person opens your dog's tag page and sends a
  message, we collect their name (optional), their phone number and/or email address and the message
  they type. To prevent abuse we also keep a scrambled (hashed) form of their internet address.
  Opening a dog's tag page or a vet link may also record the visitor's internet address, to limit
  repeated requests.
- **Visits and notes through a shared record link**: when someone uses a link you created to show
  parts of your dog's Vet Record, we keep a scrambled (hashed) form of their internet address to
  limit repeated requests, and delete it after 90 days. If they add a vet note through it, we collect
  the note and, if they are signed in to PawPi, their account and its display name.

**Information collected automatically**

- **Location** — with your permission, your device's location is used for location-based features
  (nearby places, walks, transport/pet-taxi, events, adoption listings sorted by distance, and
  lost-and-found alerts). While you drive a pet-taxi trip and choose to share it, your live location
  is shared for the duration of that trip only. You can deny or revoke location permission at any
  time in your device settings; the app continues to work with reduced location features.
- **Photos and camera** — with your permission, the app accesses your camera and photo library so
  you can add pet photos, health-check images, documents, and posts, and save the shareable daily
  frame.
- **Push notification tokens** — if you enable notifications, we store a device push token (and its
  platform, iOS/Android) so we can deliver the reminders and updates you have turned on. You can
  disable notifications in the app or your device settings, which stops delivery.
- **Device and usage data** — basic technical information needed to operate and secure the Service
  (for example, app version, device platform, and error/diagnostic information). See Section 5 for
  the anonymous usage and diagnostics data the app can send. We record the
  version of the Terms/Privacy Policy you accepted, when, and the user-agent, as a consent record.

**Payment information**

- When you pay for a service or product, payment is processed by our third-party payment processor
  (currently **MercadoPago**).
  We do **not** store full card or wallet credentials on our servers; we receive transaction status,
  amounts, currency, and references needed to fulfil your order. If you buy a physical product, we
  store the **shipping address** you provide for fulfilment.

## 3. Legal bases for processing (where applicable)

Where data-protection law (such as the GDPR) applies, we rely on:

- **Performance of a contract** — to create your account and provide the features you request
  (feed, health tracking, bookings, messaging, caregivers, etc.).
- **Consent** — for optional device permissions (location, camera/photos, notifications), for
  sharing pet health data with a service business (such as a vet), and for leaderboard opt-in. You
  can withdraw consent at any time (see Section 10).
- **Legitimate interests** — to secure the Service, prevent abuse and fraud, and operate and improve
  core functionality, and to build anonymous, aggregated pet insights (Section 5), balanced against
  your rights.
- **Legal obligation** — to keep records the law requires (e.g. certain transaction records) and to
  respond to lawful requests.

## 4. How we use your information

We use the information to:

- create and manage your account and your pets' profiles;
- provide the features you use (feed, health tracking, reminders, vet records, training, community,
  adoption, and the services marketplace);
- read the documents and document photos you upload to your dog's Vet Record, using an AI service
  (Anthropic's Claude), if you allow it, to suggest records you can review before anything is added (see Section 8);
- when you use voice entry or Quick add, turn what you say into text with a speech-to-text provider
  (AssemblyAI, or ElevenLabs or Deepgram if we switch provider) and have Anthropic's Claude read that text
  to suggest records you review before anything is saved; we keep neither the recording nor the text you
  did not save (see Section 8);
- read PawPi's own replies aloud when you are talking to it — Quick add's follow-up questions, the Voice
  tab's conversation, onboarding by voice, and the answer a business hears in its panel — using a
  text-to-speech provider (Cartesia, or AssemblyAI or ElevenLabs if we switch provider); only the short
  line PawPi wrote is sent, which may contain your pet's name, and neither we nor the app keep the audio
  (see Section 8);
- run the Voice tab's spoken conversation, when you start one, on a voice-agent provider (Cartesia): what
  you say, PawPi's replies, and the parts of your pet's file the assistant needs in order to ask you the
  right question are sent to that provider, which does the listening, the speaking and the turn-taking.
  It does not decide what to save: nothing is written to your pet's file until you review the form and
  save it yourself (see Section 8);
- enable bookings, payments, messaging, reviews, and caregiver sharing;
- send you the reminders and notifications you have set up or enabled (including push);
- show location-based content when you grant location permission;
- keep the Service safe: enforce our Terms, run content-moderation and blocking, detect and prevent
  abuse and fraud;
- find and fix bugs and improve the app, using anonymous usage and diagnostics data (see
  Section 5);
- build anonymous, aggregated statistics from pet logs and searches (see "Anonymous pet insights" in
  Section 5);
- comply with legal obligations and respond to lawful requests.

We do **not** sell your personal information, and we do **not** track you across other companies'
apps or websites for advertising. The app declares no tracking in its iOS privacy manifest.

## 5. Anonymous usage and diagnostics

To find and fix bugs and to make PawPi better, the app can send us anonymous usage and diagnostics
data. This is separate from the information you put in your account, and it is **not linked to your
account**.

**What we collect**

- which screens you open;
- which buttons and features you tap, recorded by an internal name (for example, "services tab"),
  never by anything you typed or the words shown on screen;
- progress through key steps, such as whether a form or sign-up step was viewed, completed, or
  abandoned;
- how long things take (app start-up, screens loading, and how quickly our servers respond), grouped
  into broad time ranges, and whether a request to our servers worked or failed;
- the type of technical error when something goes wrong (for example, "network error") and the
  screen it happened on, never the error message or what you were doing;
- how many reminder notifications are waiting or showing on your phone, how many of them repeat the
  same text, and whether the app could read that list, as numbers only and never the text itself;
- the app version, the major version of your operating system, your platform (iOS or Android), and
  your language setting (for example, "es-AR").

**What we never collect this way**

Your name, email address, phone number, or account ID; your pets' names or IDs; anything you write
or upload (posts, comments, messages, photos, health records); your location; or any advertising
identifier. Your IP address is not stored with these events — it is only held briefly, in scrambled
(hashed) form, to block abuse.

**How it is identified**

The data is tied to two random identifiers: an *install ID*, created on your device the first time
it is needed, and a *session ID*, which changes each time you start using the app (and again after
you have been away from it for 30 minutes or more). Both are random and generated on your device.
They are not connected to your account, email, device identifiers, or advertising identifier, so we
cannot tell which person an install belongs to.

**What we use it for**

Only to fix bugs and improve the app. We do not use it for advertising, we do not sell it, and we do
not track you across other companies' apps or websites. We do not use any advertising SDK. The app
sends these events to our own servers, and we process them with **Grafana Cloud** (Grafana Labs), a
hosting and monitoring service, and **PostHog** (PostHog, EU Cloud), a product analytics service (see
Section 8). The aggregated statistics we chart (counts and timings) do not contain the random
identifiers.

Separately, our servers send Grafana Cloud basic technical records of the requests they handle: the
type of screen or endpoint (not the full address), the result code, how long it took, and a request
reference. These records leave out your IP address, account, name, email, anything in the address
after a "?", and the content of your requests, and they are used only to detect outages and errors.
Our servers also send PostHog a technical record of each request they make to our AI provider: which
feature made it, the model, how long it took, its size in tokens, its cost and whether it worked,
never the text that was sent or received.

**Crash reports and masked screen recordings**

In the iOS and Android apps, the same switch also turns on PostHog's software kit, which we use for:

- crash and error reports: when the app crashes or hits an error, the error message, where in our
  code it happened (a technical stack trace), the app and system version, and the device model;
- masked recordings of how the app's screens are used, so we can see where people get stuck. All
  text, everything you type, all photos and images, and system pickers are covered with blocks on
  your phone before anything is sent, so a recording shows the layout of the screens, not what is
  on them. Console logs and network requests are not recorded;
- feature switches, which let us turn a new feature on gradually or switch it off quickly.

This data is tied to a random ID created by the kit, never to your account, name, email or pets.
PostHog is set up not to build a profile of you, not to store your IP address, and not to work out
your location from it.

**Your control**

This is on by default, and you can turn it off at any time in **Settings → Help improve PawPi
(anonymous)**. When you switch it off, the app stops sending data, clears anything still waiting to
be sent, and deletes the install ID from your device. (It sends one last signal that you opted out,
so we can count opt-outs.) If you switch it back on later, the app starts over with a new random ID
that is not connected to the old one. Switching it off also stops the crash reports, screen
recordings and feature switches described above. Your choice is kept on your device, even if you log
out.
Deleting the app may not remove the install ID on every device, so the switch is the reliable way to
remove it.

We can also switch this collection off for everyone from our servers at any time, and the app will
stop sending.

**Our website**

On the public pages of our website (the home page, landing pages, and the legal and support pages),
we count page views so we know which pages people find useful. For each view, your browser sends our
own server the page address, the site you came from (only its domain), any campaign tags in the link
(the "utm" values) and the page language, together with a random ID that lasts only while the browser
tab is open. Our server adds the general device type (phone, tablet or computer) and passes this to
PostHog without your IP address. We do not use cookies or any third-party script for this, we do not
count views of pages behind a login or of private shared links, and we do not count anything if your
browser sends a "Global Privacy Control" or "Do Not Track" signal.

The websites that businesses publish with PawPi (pages under pawpi.info/sitio/) run no script at all, so
our server counts each page view as it answers it: the page address, the site you came from (only its
domain), any campaign tags in the link, the page language, the general device type and your country
(only the two-letter code). To count one person once per site per day, the server makes a code from your
network address and browser type mixed with a random value that is replaced every day and never stored,
so the code cannot be traced back to you and cannot link your visits across days or across sites. Your IP
address itself is not sent to PostHog. When a search engine, an AI assistant (such as ChatGPT, Claude or
Perplexity) or another automated service reads these pages or our public business directory, we record
only its name, which page or directory feature it used and which businesses the directory showed it.

### Anonymous pet insights

PawPi learns from everything owners log, so the app can get better for every dog. For that we build
**anonymous, aggregated statistics** from the pet information and logs in Section 2 (for example
species, breed, age range, size range, whether a vomiting episode, a walk or a weight was logged
in a month, and whether one of the General Check's areas — eyes, ears, teeth, skin, paws, face, mood or
energy — was marked as looking changed, with the finding chosen from our own fixed list, never your own
words) and from what people search for in the app (for example "vet, Saturday morning,
Palermo", how far ahead, and how many results were found).

- **Only groups, never individuals.** A statistic is only kept when it covers at least **10
  different owners** (or, for searches, at least 10 searches). It contains no names, accounts, pet
  names, photos, notes, documents, exact dates, addresses or locations finer than a neighbourhood or
  city.
- **Searches are anonymous from the start.** We store the type of service, a neighbourhood or city
  label, the wanted day and part of the day, simple filters and a result range, with no account,
  device identifier or search text.
- **How features are used, counted anonymously.** We keep daily counts of what kind of thing is done
  in the app: for example "a food log was kept from a Quick add said by voice, in the morning, on
  iPhone", "a vet search found no results", "a grooming booking was made" or "a medication reminder
  was created". These counts have no account, pet, words, recording, device identifier or place.
  They are kept for 25 months and follow the same switch below.
- **What we use it for.** To improve PawPi (for example, to show you how your dog compares with
  similar dogs, or to help more businesses with free appointments join where people are looking), and
  to describe overall patterns, in aggregated form only, to businesses, veterinarians and insurers
  that work with PawPi. **We never sell your personal information and never give anyone your or your
  pet's records through this.**
- **Your control.** This is on by default. You can turn it off at any time in **Settings → Help
  build anonymous pet insights**. When it is off, your pets' logs are left out of every later update
  of these statistics, including past months, and your use of features is no longer counted.
  Statistics already built hold no information about you.
  Voice entry works the same whether this is on or off: recordings and their text are never kept by
  PawPi and never go into these statistics.
- **Legal basis.** Our legitimate interest in improving the Service with anonymous statistics
  (GDPR art. 6(1)(f)); switching it off is your right to object. In Argentina, data is used only in
  dissociated form (Law 25.326).
- **Retention.** Anonymous search records are deleted after 25 months; the aggregated statistics
  contain no personal data.

## 6. Health information disclaimer

PawPi helps you **track changes and prepare better conversations with your veterinarian. It does not
diagnose, prescribe, or replace professional veterinary care.** Health content you enter is stored
to help you organize records and notice patterns. Documents you upload to the Vet Record are also
sent to Anthropic (Claude), if you allow it, to read them and suggest records, which you review before anything is
added (see Section 8). Any "insights" are informational and behavioural, never diagnostic.
Prescriptions appear in the app only as records issued by a licensed veterinary provider through the
Service.

## 7. How information is shared

We share information only as needed to run the Service:

- **With other users, when you choose to** — your public dog profile, posts, and other content you
  post are visible to other users according to the feature (for example, a public post is public; a
  private walk is visible only to people you invite). Lost-and-found alerts are visible to other
  users while active. Demo/seed content is excluded from all real users' feeds and discovery.
- **With service providers you transact with** — when you book, message, review, apply to adopt, or
  request a prescription/insurance quote, the relevant business receives the information needed to
  serve you, including what you write or attach yourself. **Your dog's Vet Record is opened to a
  business only when you choose to share it** (see "Sharing your dog's Vet Record with a business"
  below in this section; vet links, vet invite links and shared record links you create are also
  described in this section).
- **With people you invite** — family members or caregivers you grant access to, at the scope and for
  the duration you set; you can revoke access at any time.
- **Finders, your dog's family and caregivers**: what a finder sends goes to the dog's owner and to
  the family members and caregivers who have active access to that dog, in the app and in a
  notification that may appear on the lock screen.
- **What your dog's public pages show (you decide)**: if you choose to show your phone number, your
  email address or both as ways to be reached, what you chose is shown to anyone who opens the dog's
  tag page or a vet link; if you choose neither (private message only, or no contact), neither is
  shown. The emergency contact from the medical profile appears on the tag page only if you turn on
  "Show my emergency contact on the pet tag" (off by default), and on a full vet link only if you
  chose to show your phone number or email address. Make sure that person agrees before you share
  their details.
- **With processors and infrastructure providers (subprocessors)** — see Section 8.
- **For legal reasons** — to comply with the law, enforce our Terms, or protect the rights, safety,
  and security of users and the public.

### Sharing your dog's Vet Record with a business

Only the dog's owner can give or end this access. You choose the business, and the access applies to
every active member of that business's team in PawPi, including people who join the team while it
lasts.

**Sharing by parts.** In app versions that let you choose, you pick a vet business (or share from a
booking with another pet-care business), at least one of the parts below (nothing is selected for
you) and how long: 7 days, 30 days, 1 year, or until you revoke it. This access is read only and
includes what is added to the chosen parts while it lasts. Sharing by parts again with the same
business replaces your earlier choice.

- **Medical profile** — microchip, spay/neuter status and date, your usual vet and clinic with their
  contact details, and medical notes.
- **Emergency contact** — that person's name and phone number.
- **Insurance** — insurance company and policy number.
- **Vet notes** — all notes, yours and those added by vets.
- **Vaccinations** — the vaccination records.
- **Documents** — the list of documents and their files, whatever they contain.
- **Photo checks** — health photo checks, their photos and what was noted on them.
- **Lab results** — the result entries; attached documents, such as lab reports, are under Documents.

The allergy, condition, surgery, medication, prescription and daily health log sections are not part
of these choices, although such information can appear inside a note, document or photo that you
share.

**Older full access.** Older app versions, access given before you could choose parts, and approving
everything a business asked for use one bundle that lasts until you revoke it. Its viewing access
lets the business's team see the whole medical profile (including the emergency contact and
insurance), all vet notes and vaccinations, and open a private file of your dog if they have its
exact reference (for example, one they saw earlier). It does not list your documents, photo checks or
lab results. Approving everything a business asked for can also let its team add vet notes,
prescriptions or vaccinations to your dog's record and, if it asked for this, record care sessions
such as walks or grooming.

**Inviting a vet who is on PawPi.** In app versions that offer it, as the dog's owner you can look up
a vet business published on PawPi, by its name or handle, or by typing in full the username of the
account that owns it, and
send it an invitation inside PawPi, with no link. The search shows only the business's name, handle,
logo and location. You choose the parts and the length as under "Sharing by parts" and confirm. The
invitation shares nothing from the Vet Record: until it is answered, active members of that
business's team can see your dog's name, your display name (left out if it contains an email
address), the parts you chose, the length, when you sent it and the date by which it must be
answered.

If a team member accepts, the team gets the read-only access by parts described above, to exactly
those parts, from that moment and for the length you chose; it replaces any earlier access that
business had to that dog's record. If they decline, or nobody answers within 7 days, nothing is
shared. You can withdraw it while it is unanswered. It is also withdrawn if meanwhile you share
that dog's record with the same business another way, approve or deny a request from it, or revoke
its access, and it cannot be accepted if the dog changes owner or after a block between you and the
business's owner or the person answering. We notify the business's team when you send it, and you
when it is accepted or declined. For each invitation we store the dog, your account, the business,
the parts, the length, when it was sent and until when it could be answered, what became of it and
when, which team member answered it and the access it created, and we keep that record until the
dog, your account or the business is deleted.

**Inviting a vet by link.** Some app versions let you, as the dog's owner, create an invite link
for that dog and send it to your vet yourself; PawPi sends no email. It is not the same as the
public vet link mentioned above, or as a shared record link (below). The invite link expires after 7 days, works once, and you can
withdraw it while it has not been used. It is not tied to one particular business: any signed-in,
active team member of a vet business published on PawPi who has the link can see your dog's name,
your display name and the date the link expires, with no photo and nothing from the Vet Record. Send
it only to the vet you mean to invite.

Accepting the invite only sends you a request from that business to view the record. The business
sees nothing in the record unless you approve the request. You can share by parts, in app versions
that let you choose, or deny the request. If that business already has a booking for your dog, you
can also approve everything asked (the viewing access described under "Older full access" above,
which lasts until you revoke it). For each invite we store the dog, your account, when it was
created and when it expires, whether and when you withdrew it and, once used, when, by which team
member and for which business. We store a scrambled (hashed) form of the link's secret code, not the
link itself, and keep the invite record until the dog or your account is deleted.

**How it ends, and what we record.** You can revoke access at any time on the app's Data Access
screen. Access shared by parts also ends by itself when its time is up. PawPi checks the access every
time the team opens the record or a private file, so new views are refused as soon as you revoke it
or it expires. We log those reads and anything added through the access (which access, which team
member, what and when), and we keep a record of the access you gave. We notify the business's team
when you give access and when you end it.

**What ending access cannot undo.** It does not take back what the team already saw, downloaded,
copied or noted, and a prescription a vet issued stays visible to that vet business. A temporary link
to a private file opened just before can keep working for about a minute. Some files use a long web
address that works for anyone who has it, without signing in: documents and health photos saved with
earlier app versions (or with an older version still in use), and attachments sent in messages.
Ending access does not switch those addresses off.

### Sharing parts of your dog's Vet Record by link, without an account

In app versions that offer it, as the dog's owner you can create a shared record link and send it
yourself; PawPi sends nothing. **Anyone who has the link can see the parts you chose, without
signing in**, including anyone it is forwarded to. It is not tied to a person or a business. Before
creating it you choose at least one of the parts listed above under "Sharing by parts" (nothing is
selected for you), how long it lasts (7 days, 30 days or 1 year) and whether it allows adding vet
notes (off unless you turn it on), and you accept a warning that says this.

The link shows your dog's name, your display name, the date the link ends and the chosen parts,
including what is added to them while it works. The Vet notes part includes every note and the name
shown on it. A document or photo saved to a private file opens through a temporary address that
works for about a minute. Files that use a long web address, saved with earlier app versions, are
listed but are not opened through the link, although a note or other text you share may contain
addresses or details of its own.

If you allow notes, whoever has the link can add vet notes to your dog's record. Nothing can be
changed or deleted through a link. Such a note is marked as added through a shared link. If the
person was signed in to PawPi, the note shows the display name of their account and we record which
account added it; if they were not signed in, or their account has no display name, it shows as
"Anonymous". The note is part of your dog's record: you, the people who can see that record and
anyone you share the vet notes with can read it, and you can delete it. If its signed-in author
deletes their account, their name on the note is replaced by "Former member".

You can remove a link at any time in the app (from the share screen or Data Access), and it ends by
itself on its date. PawPi checks the link on every request made with it, so new views, files and
notes are refused as soon as you remove it or it ends. Removing it does not take back what someone
already saw, downloaded, copied or noted, a temporary file address opened just before can keep
working for about a minute, and notes already added stay until you delete them. We do not keep a log
of who viewed a link. For each link we store the dog, your account, the parts, whether notes are
allowed, when it was created and when it ends, and whether and when you removed it. We store a
scrambled (hashed) form of the link's secret code, not the link itself, and keep that record until
the dog or your account is deleted.

## 8. Subprocessors and third parties

We use the following categories of vendors to run the Service. They process data on our behalf under
contract, only as needed:

- **Supabase** (PostgreSQL database and file storage) — Purpose: Primary database, and storage of the photos, documents and media you upload; Data involved: All app data described above, including the files you upload
- **Railway** — Purpose: Web/API application hosting; Data involved: Requests to the API; data in transit
- **Cloudflare** — Purpose: DNS and traffic delivery for pawpi.info: requests from the app and the website to our servers pass through Cloudflare's network; Data involved: Requests in transit, including your IP address and the content of those requests, which Cloudflare handles only to deliver them to us and keep the service available
- **Expo** (push service) — Purpose: Delivering push notifications (Expo passes them to Apple's or Google's push service); Data involved: Device push token, notification content
- **MercadoPago** — Purpose: Payment processing; Data involved: Transaction amount/status/reference; you provide payment details directly to them
- **Resend** — Purpose: Transactional email (e.g. password reset, digests); Data involved: Your email address, message content
- **Anthropic** (Claude, an AI model) — Purpose: Reading the documents and document photos you upload to your dog's Vet Record and suggesting records you can review before anything is added; and reading what you type or say in Quick add (as text) with your pets' basic details, to suggest records you review before saving; Data involved: This happens only if the person who uploads the document (you or a family member you invited) allows it: the app asks the first time, the choice can be changed anytime in Settings ("Let PawPi read my documents"), and turning it off does not recall documents already sent. We send the uploaded file (large photos are resized first), with everything written, shown or embedded in it; its file type; and a fixed instruction from PawPi asking to extract only the records present in the document, with the list of record fields to fill in. PawPi does not add your name, email address, account details, your dog's name or the file name to that request, although the document itself may contain such details. [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy) · [Anthropic's Commercial Terms](https://www.anthropic.com/legal/commercial-terms)
- **AssemblyAI** — Purpose: Turning a voice recording into text when you use voice entry (Quick add, voice search in Services, or changing a past entry by voice), so you can review it before anything is saved; Data involved: The recording (at most about a minute) and, as spelling hints, your pets' names. PawPi sends it from our server to AssemblyAI's servers in the European Union, or, with live voice (the words appear while you talk), your phone streams it straight to those servers using a short-lived access PawPi gives it; PawPi keeps neither the audio nor its text. [AssemblyAI's privacy policy](https://www.assemblyai.com/legal/privacy-policy)
- **ElevenLabs** and **Deepgram** — Purpose: Alternative speech-to-text providers we may use instead of AssemblyAI for the same voice entry (only one provider is used at a time); Data involved: The same recording and pets' names, sent from our server to the provider's servers, which may be in the United States. PawPi keeps neither the recording nor its text. [ElevenLabs' privacy policy](https://elevenlabs.io/privacy-policy) · [Deepgram's privacy policy](https://deepgram.com/privacy)
- **Cartesia** — Purpose: Reading PawPi's own spoken lines aloud, so you can keep talking instead of reading: Quick add's follow-up questions, the Voice tab's conversation, onboarding by voice, and the answer a business hears in its panel; Data involved: Only the short line PawPi wrote (at most about 240 characters), which may contain your pet's name. It is sent from our server to Cartesia's servers, which may be in the United States, and the audio comes straight back. Never a recording of your voice, a vet record, or a business's client list. PawPi does not store the line or the audio. AssemblyAI and ElevenLabs can read lines aloud instead of Cartesia if we switch provider (one provider at a time), and receive the same short line and nothing else. When you start a spoken conversation in the Voice tab, Cartesia also acts as the voice agent for that conversation, and then more is involved: the audio of what you say, the text of both sides of the conversation, and the parts of your pet's file the assistant needs in order to ask you the right question (for example your pet's name and which vaccines are missing). Still never your contact details, a business's client list, or a vet record you did not bring up. The conversation is not written to your pet's file by the agent: it proposes a form, and nothing is saved until you check it and save it yourself. [Cartesia's privacy policy](https://cartesia.ai/legal/privacy)
- **Apple** — Purpose: Sign in with Apple, if you choose it; and, on iPhone, the maps and address lookup built into iOS (Apple Maps); Data involved: For sign-in, the basic profile Apple shares with us (name and email, subject to your choices, including Apple's private-relay email). For maps, the area you view and any coordinates you ask to turn into a street address are handled by Apple's system services. [Apple's privacy policy](https://www.apple.com/legal/privacy/)
- **Google** — Purpose: Sign in with Google, if you choose it; Data involved: The basic profile Google shares with us (name and email, subject to your choices). [Google's privacy policy](https://policies.google.com/privacy)
- **Grafana Cloud** (Grafana Labs) — Purpose: Hosting and monitoring of the anonymous usage and diagnostics data described in Section 5; Data involved: Anonymous usage and diagnostics events and statistics, tied only to random identifiers — no name, email, account, pet, content, or location data
- **PostHog** (PostHog Inc., EU Cloud, hosted in Frankfurt, Germany) — Purpose: Product analytics, crash and error reports, masked screen recordings and feature switches described in Section 5, and technical records of our requests to our AI provider; Data involved: Anonymous usage events, error messages and stack traces, masked screen recordings and device/app versions, tied only to random identifiers — no name, email, account, pet, content, IP address, or location data
- **Daily** (Daily.co) — Purpose: Video calls for veterinary telehealth consultations; Data involved: When you join a video consultation, Daily handles your account name (shown to the other participant), your audio and video, any chat messages and any screen you share during the call, and technical connection data such as your IP address. [Daily's privacy policy](https://www.daily.co/privacy/)
- **Expo** (app updates) — Purpose: Checking for and delivering updates to the app's code; Data involved: When the app starts, it asks Expo's update service whether an update is available and sends the app version and update identifiers, your platform (iOS or Android), the update channel, a random client identifier, and your IP address. [Expo's privacy policy](https://expo.dev/privacy)
- **OpenStreetMap Foundation** (Nominatim) — Purpose: Turning a place name or address you type into map coordinates when you use the "search a location" filter in Services; Data involved: The text you type in that search and your IP address, sent directly from your device. [OpenStreetMap Foundation privacy policy](https://osmfoundation.org/wiki/Privacy_Policy)

OpenStreetMap Nominatim is a public service that the app contacts directly from your device. Apple and Google are
the sign-in and map services built into your device or chosen by you. Each of these handles your data under its
own privacy policy, linked above. We keep this list current as our vendors change. We do not permit the
vendors we engage under contract to use your data for their own purposes.

## 9. Data retention

We keep your information for as long as your account is active or as needed to provide the Service.
You can delete individual content within the app at any time (posts, comments, logs, pets). When you
delete your **account**, we remove the account and the data you own (your profile, pets, and the
records associated with them, including your orders and payment records in our database). The photos,
videos and documents you uploaded for that data are erased from our file storage too, except files that
information we keep still uses (see below); copies a device already showed can stay in that device's cache.
Deleting
your account does not remove records that belong to someone else or to a separate business: for
example, a provider's own record of a past appointment stays with that provider (no longer linked to
your account), and a business you created is a separate listing that deleting your personal account
does not remove. We may also keep limited data where the law requires it or where it is needed to
resolve disputes or enforce our Terms, and our payment processor keeps its own payment records under
its own policy. Push tokens are removed when you disable notifications or delete your account.
Backups are rotated on a routine schedule.

Anthropic, which reads the documents you upload to the Vet Record (see Section 8), keeps content sent
through its API for a limited period under [its own retention policy](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data),
and longer where required by law or to enforce its usage policies.

The speech-to-text provider (AssemblyAI, ElevenLabs or Deepgram) receives a voice recording only to return its text,
and keeps it only as its own policy allows; PawPi stores neither the recording nor its text.

The text-to-speech provider (Cartesia, AssemblyAI or ElevenLabs) receives only the short line PawPi wrote, to return the
audio of it, and keeps it only as its own policy allows; PawPi stores neither the line nor the audio.

The voice-agent provider (Cartesia) receives, for a spoken conversation you start in the Voice tab, the audio of what you
say, the text of both sides, and the parts of your pet's file the assistant needs to ask you the right question, and keeps
them only as its own policy allows. PawPi keeps the conversation only until you save or discard the form it proposes.

For dogs that others shared with you, you can choose to delete the posts you published about them.
Health logs and vet-record entries you added are part of that dog's care history: they stay with its
owner, no longer linked to you and shown as "Former member". If you delete your account and you had
shared a dog, the dog and everything recorded about it is deleted, including what the people you
shared it with added. We tell them before it happens.

The name, phone number, email address and message sent by someone who found a dog are deleted
automatically after 90 days, from the owner's notifications and from those of the family members and
caregivers who received them (sooner for anyone who deletes their account). We keep only that a
message arrived and the dog's name. The scrambled internet address used against abuse is also
deleted after 90 days. Notifications already delivered to a phone stay there until dismissed, and
backups are rotated on a routine schedule. A finder can ask us to delete their details earlier by
writing to support.

## 10. Your choices and rights

Depending on where you live, you may have rights to access, correct, export, or delete your personal
information, and to object to or restrict certain processing, and to withdraw consent. To exercise
these rights, contact us at **support@pawpi.info**. We will respond within the time the applicable
law requires.

You can also:

- control camera, photo, location, and notification permissions in your device settings;
- turn off anonymous usage and diagnostics in **Settings → Help improve PawPi (anonymous)**;
- edit or delete pets, posts, comments, logs, and other content within the app;
- revoke a caregiver's or provider's access at any time;
- delete your account in the app (Settings → Delete account).

### Rights under EU and Spanish data protection law

The data controller is established in Spain, so the EU General Data Protection Regulation (GDPR) and
Spain's Organic Law 3/2018 on the Protection of Personal Data and the Guarantee of Digital Rights
(LOPDGDD) apply to this processing, wherever you live. You have the rights of access, rectification,
erasure, restriction of processing, data portability, and objection. To exercise them, write to
**support@pawpi.info**. You also have the right to lodge a complaint with the Spanish Data Protection
Agency (Agencia Española de Protección de Datos, AEPD): [www.aepd.es](https://www.aepd.es). These
rights add to, and do not limit, any rights you have under the law of the place where you live.

Some of the providers listed in Section 8 may process your information outside the European Economic
Area; where the GDPR requires it, we use appropriate safeguards for those transfers (see Section 13).

## 11. Deleting your account

You can permanently delete your account from **Settings → Delete account**. This irreversibly removes
your account and the data you own (your profile, pets, the records associated with them, and the files
you uploaded for them), subject
to the limited legal retention described in Section 9. This is separate from logging out or resetting
local app data.

For dogs that others shared with you, you can choose to delete the posts you published about them.
Health logs and vet-record entries you added are part of that dog's care history: they stay with its
owner, no longer linked to you and shown as "Former member". If you delete your account and you had
shared a dog, the dog and everything recorded about it is deleted, including what the people you
shared it with added. We tell them before it happens.

## 12. Children's privacy

PawPi is not directed to anyone under 18, and we do not knowingly collect personal information from
them. If you believe someone under 18 has provided us information, contact us and we will delete it.

## 13. International transfers

Your information may be processed in countries other than where you live, including where our hosting
and processing vendors operate (for example, database and hosting infrastructure may be located
outside your country). Where required, we use appropriate safeguards for such transfers.

## 14. Security

We use technical and organizational measures to protect your information, including **row-level
security** so each user's data is scoped to that user (owner, an accepted caregiver you invited, or
the team of a business you gave access to, for what that access covers; a shared record link you
create opens only what that link covers), hashed passwords, and encrypted transport. No method of
transmission or storage is 100% secure, but
we work to protect your information and continually improve our safeguards.

## 15. Changes to this Policy

We may update this Policy from time to time. We will update the "Last updated" date and, for material
changes, provide additional notice within the app. We record the policy version you accepted.

## 16. Contact us

Questions about this Policy or your data: **support@pawpi.info**, Tanquetats 2022,
Calle Torrente 18 26, 46014 Valencia, Spain.
