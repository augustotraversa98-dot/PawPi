import { useState } from "react";
import { useNavigate } from "react-router";
import {
  PawPrint,
  Loader2,
  Plus,
  Dog,
  Check,
  X,
  Image as ImageIcon,
  ArrowUp,
  ArrowDown,
  Trash2,
  RotateCcw,
  Search,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  HeartHandshake,
  CheckCircle2,
} from "lucide-react";
import { toast } from "sonner";
import {
  useAdoptableListings,
  useCreateAdoptableListing,
  useUpdateAdoptableListing,
  useDeleteAdoptableListing,
  useRelistAdoptableListing,
  useAdoptionApplications,
  useReviewAdoptionApplication,
  useOpenAdoptionApplicantThread,
  useProvider,
  useUpdateProviderProfile,
  usePaymentAccounts,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import ImageUploader from "./ImageUploader";
import VideoUploader from "./VideoUploader";
import adoptionCopy from "../i18n/adoption";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatMoney, plural } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { centsToInput, dollarsToCents } from "../lib/money";

// /provider/adoption — the adoption PLACE's listing + application workspace (ticket 2.12).
// Manage adoptable DOGS (in the dog-profile field shape) and REVIEW incoming APPLICATIONS
// (under_review / declined / approved). APPROVAL creates the adopter's pet + marks the listing
// adopted (server-side app_approve_adoption). RLS (0038) + the 'adoption' capability gate +
// shelter-admin writes are the real guards. Fees/donations + chat REUSE the 2.3 / 2.5 layers.

function money(cents, currency = "ARS", lang = "en") {
  if (cents == null) return "";
  if (cents === 0) return adoptionCopy[lang].free;
  return formatMoney(cents, currency, lang);
}

// Parse the editor's age inputs (years + optional months) into DB values so a listing
// no longer always saves NULL → "Age unknown". Empty → null (age genuinely unknown).
// Validates: years a non-negative integer; months a whole number 0–11. Returns either
// { ok: true, age_years, age_months } or { ok: false, error } (a key of the dictionary's `age`).
// Both create + edit use it.
function parseAge(yearsStr, monthsStr) {
  const field = (s) => {
    const t = String(s ?? "").trim();
    if (t === "") return { value: null };
    // Digits only — rejects decimals, signs, and stray text (so no negative ages).
    if (!/^\d+$/.test(t)) return { error: true };
    return { value: parseInt(t, 10) };
  };
  const y = field(yearsStr);
  const m = field(monthsStr);
  if (y.error) {
    return { ok: false, error: "invalidYears" };
  }
  if (m.error || (m.value != null && m.value > 11)) {
    return { ok: false, error: "invalidMonths" };
  }
  return { ok: true, age_years: y.value, age_months: m.value };
}

// Application questions editor (adoption applications v2) — an ordered list the applicant answers
// on apply. Add / edit / remove / reorder; the parent owns the array. Used by both the create and
// the edit form so a listing's questions are managed the same way in both.
function QuestionsEditor({ questions, onChange }) {
  const { t } = useProviderCopy(adoptionCopy);
  const [draft, setDraft] = useState("");

  const add = () => {
    const t = draft.trim();
    if (!t) return;
    onChange([...questions, t]);
    setDraft("");
  };
  const remove = (i) => onChange(questions.filter((_, idx) => idx !== i));
  const editAt = (i, val) => onChange(questions.map((q, idx) => (idx === i ? val : q)));
  const move = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const next = questions.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div>
      <p className="text-sm font-semibold text-[#3B241B]">{t.questions.heading}</p>
      <p className="mb-2 text-xs text-[#7A6254]">{t.questions.help}</p>
      <div className="space-y-2">
        {questions.map((q, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              value={q}
              onChange={(e) => editAt(i, e.target.value)}
              aria-label={fill(t.questions.itemAria, { position: i + 1 })}
              className="flex-1 rounded-lg border px-3 py-2 text-sm"
              style={{ borderColor: COLORS.peach }}
            />
            <button
              type="button"
              onClick={() => move(i, -1)}
              disabled={i === 0}
              aria-label={fill(t.questions.moveUpAria, { position: i + 1 })}
              className="rounded-lg border p-2 disabled:opacity-40"
              style={{ borderColor: COLORS.peach, color: "#3B241B" }}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => move(i, 1)}
              disabled={i === questions.length - 1}
              aria-label={fill(t.questions.moveDownAria, { position: i + 1 })}
              className="rounded-lg border p-2 disabled:opacity-40"
              style={{ borderColor: COLORS.peach, color: "#3B241B" }}
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={fill(t.questions.removeAria, { position: i + 1 })}
              className="rounded-lg border p-2"
              style={{ borderColor: COLORS.peach, color: COLORS.terracotta }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={t.questions.addPlaceholder}
          aria-label={t.questions.addPlaceholder}
          className="flex-1 rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-white"
          style={{ backgroundColor: COLORS.coral }}
        >
          <Plus className="h-3.5 w-3.5" /> {t.questions.add}
        </button>
      </div>
    </div>
  );
}

// Render an application's answers for the shelter's review. v2 stores an ordered array of
// { question, answer } (self-describing). Legacy rows stored a flat object → render its entries.
function AnswerLines({ answers }) {
  const { t } = useProviderCopy(adoptionCopy);
  let rows = [];
  if (Array.isArray(answers)) {
    rows = answers
      .filter((a) => a && (a.question || a.answer))
      .map((a) => [a.question || t.applications.questionFallback, a.answer]);
  } else if (answers && typeof answers === "object") {
    rows = Object.entries(answers);
  }
  const filled = rows.filter(([, v]) => v != null && String(v).trim() !== "");
  if (filled.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {filled.map(([q, v], i) => (
        <p key={i} className="text-sm text-[#7A6254]">
          <span className="font-semibold text-[#3B241B]">{q}:</span> {String(v)}
        </p>
      ))}
    </div>
  );
}

export default function ProviderAdoption({ providerId }) {
  const { t } = useProviderCopy(adoptionCopy);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-5 md:px-6 md:py-8">
      <div className="mb-6 flex items-center gap-3">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: COLORS.peach }}
        >
          <PawPrint className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div>
          <h1 className="text-xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
        </div>
      </div>

      <CreateListingForm providerId={providerId} />

      <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wide text-[#7A6254]">
        {t.dogsHeading}
      </h2>
      <ListingList providerId={providerId} />

      <h2 className="mb-3 mt-10 text-sm font-bold uppercase tracking-wide text-[#7A6254]">
        {t.applicationsHeading}
      </h2>
      <ApplicationList providerId={providerId} />

      <h2 className="mb-3 mt-10 text-sm font-bold uppercase tracking-wide text-[#7A6254]">
        {t.donations.heading}
      </h2>
      <DonationsCard providerId={providerId} />
    </div>
  );
}

// "Donar a este lugar" on the app's pet page offers what is set here: Mercado Pago (when connected, on Ventas;
// PawPi takes no commission on a donation) and/or the place's own transfer details (alias, CBU or CVU), shown
// with a copy button. With neither, the app hides the button.
const DONATION_INFO_MAX = 300;
function DonationsCard({ providerId }) {
  const { t, lang } = useProviderCopy(adoptionCopy);
  const navigate = useNavigate();
  const { data } = useProvider(providerId);
  const { data: accounts } = usePaymentAccounts(providerId);
  const save = useUpdateProviderProfile(providerId);
  const saved = data?.provider?.donation_info ?? "";
  const [draft, setDraft] = useState(null); // null = untouched, follows the saved value
  const value = draft ?? saved;
  const mpConnected = accounts?.accounts?.mercadopago?.connected === true;

  const submit = async (e) => {
    e.preventDefault();
    try {
      await save.mutateAsync({ donation_info: value.trim() });
      setDraft(null);
      toast.success(value.trim() ? t.donations.saved : t.donations.cleared);
    } catch (err) {
      toast.error(serverErrorMessage(err, lang, t.donations.saveFailed, adoptionCopy));
    }
  };

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border p-4"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      <div className="flex items-start gap-3">
        <HeartHandshake className="mt-0.5 h-5 w-5 shrink-0" style={{ color: COLORS.coral }} />
        <p className="text-sm text-[#7A6254]">{t.donations.body}</p>
      </div>

      <div className="mt-4 rounded-xl p-3" style={{ backgroundColor: COLORS.peach }}>
        <p className="text-sm font-semibold text-[#3B241B]">{t.donations.mpTitle}</p>
        {mpConnected ? (
          <p className="mt-1 flex items-center gap-1.5 text-sm text-[#3B241B]">
            <CheckCircle2 className="h-4 w-4" style={{ color: COLORS.coral }} />
            {t.donations.mpOn}
          </p>
        ) : (
          <p className="mt-1 text-sm text-[#7A6254]">
            {t.donations.mpOff}{" "}
            <button
              type="button"
              onClick={() => navigate("/provider/sales")}
              className="font-semibold underline"
              style={{ color: COLORS.coral }}
            >
              {t.donations.mpConnect}
            </button>
          </p>
        )}
      </div>

      <label className="mt-4 block text-sm font-semibold text-[#3B241B]" htmlFor="donation-info">
        {t.donations.transferLabel}
      </label>
      <p className="text-xs text-[#7A6254]">{t.donations.transferHint}</p>
      <textarea
        id="donation-info"
        value={value}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={DONATION_INFO_MAX}
        placeholder={t.donations.transferPlaceholder}
        rows={2}
        className="mt-2 w-full rounded-lg border px-3 py-2 text-sm"
        style={{ borderColor: COLORS.peach }}
      />
      <button
        type="submit"
        disabled={save.isPending || draft === null || draft.trim() === saved}
        className="mt-3 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
        style={{ backgroundColor: COLORS.coral }}
      >
        {save.isPending ? t.donations.saving : t.donations.save}
      </button>
    </form>
  );
}

function CreateListingForm({ providerId }) {
  const create = useCreateAdoptableListing(providerId);
  const { t, lang } = useProviderCopy(adoptionCopy);
  const [name, setName] = useState("");
  const [breed, setBreed] = useState("");
  const [ageYears, setAgeYears] = useState("");
  const [ageMonths, setAgeMonths] = useState("");
  const [fee, setFee] = useState("");
  const [story, setStory] = useState("");
  // Media (ticket 2.85): photos → photo_urls[] (first = cover, reorder/remove); video → video_url.
  const [photos, setPhotos] = useState([]);
  const [videoUrl, setVideoUrl] = useState(null);
  // Per-listing application questions (adoption applications v2). Seeded with a recommended
  // starter question so every new listing captures a phone the shelter can call (there is no phone
  // field on the applicant's profile); the shelter can edit/remove/reorder or add more. null = the
  // seed is untouched, so it follows the panel's language until then.
  const [editedQuestions, setQuestions] = useState(null);
  const questions = editedQuestions ?? [t.questions.defaultQuestion];

  const submit = async (e) => {
    e.preventDefault();
    if (!name) {
      toast.error(t.form.nameRequired);
      return;
    }
    const age = parseAge(ageYears, ageMonths);
    if (!age.ok) {
      toast.error(t.age[age.error]);
      return;
    }
    // Blank = free. An unreadable amount stops the save.
    const feeAmount = dollarsToCents(fee, lang);
    if (feeAmount.error) {
      toast.error(feeAmount.error);
      return;
    }
    try {
      await create.mutateAsync({
        name,
        breed: breed || null,
        age_years: age.age_years,
        age_months: age.age_months,
        adoption_fee_cents: feeAmount.cents ?? 0,
        story: story || null,
        photo_urls: photos,
        video_url: videoUrl || null,
        application_questions: questions,
      });
      toast.success(t.form.listed);
      setName("");
      setBreed("");
      setAgeYears("");
      setAgeMonths("");
      setFee("");
      setStory("");
      setPhotos([]);
      setVideoUrl(null);
      setQuestions(null);
    } catch (err) {
      toast.error(serverErrorMessage(err, lang, t.form.listFailed, adoptionCopy));
    }
  };

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border p-4"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t.form.namePlaceholder}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
        <input
          value={breed}
          onChange={(e) => setBreed(e.target.value)}
          placeholder={t.form.breedPlaceholder}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
        <input
          value={ageYears}
          onChange={(e) => setAgeYears(e.target.value)}
          placeholder={t.form.ageYearsPlaceholder}
          inputMode="numeric"
          aria-label={t.form.ageYearsAria}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
        <input
          value={ageMonths}
          onChange={(e) => setAgeMonths(e.target.value)}
          placeholder={t.form.ageMonthsPlaceholder}
          inputMode="numeric"
          aria-label={t.form.ageMonthsAria}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
        <input
          value={fee}
          onChange={(e) => setFee(e.target.value)}
          placeholder={t.form.feePlaceholder}
          inputMode="decimal"
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
      </div>
      <textarea
        value={story}
        onChange={(e) => setStory(e.target.value)}
        placeholder={t.form.storyPlaceholder}
        rows={2}
        className="mt-3 w-full rounded-lg border px-3 py-2 text-sm"
        style={{ borderColor: COLORS.peach }}
      />

      {/* Media (ticket 2.85) — photos[0] is the cover; one short intro video. Real uploads only. */}
      <div className="mt-4">
        <ImageUploader value={photos} onChange={setPhotos} label={t.form.photosLabel} />
      </div>
      <div className="mt-4">
        <VideoUploader value={videoUrl} onChange={setVideoUrl} />
      </div>

      <div className="mt-4">
        <QuestionsEditor questions={questions} onChange={setQuestions} />
      </div>

      <button
        type="submit"
        disabled={create.isPending}
        className="mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
        style={{ backgroundColor: COLORS.coral }}
      >
        <Plus className="h-4 w-4" />
        {create.isPending ? t.form.submitting : t.form.submit}
      </button>
    </form>
  );
}

// Shared management toolbar for both lists (dogs + applications): a fast case-insensitive
// type-search over the already-loaded rows plus status filter chips. Purely client-side —
// no new fetch — so it's instant at these list sizes. `chips` is [{ value, label }]; the
// selected chip and the search text both compose in each list's filter below.
function FilterBar({ query, onQuery, searchPlaceholder, searchLabel, chips = [], chip, onChip }) {
  return (
    <div className="mb-3 space-y-2">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
          style={{ color: COLORS.mutedBrown }}
        />
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm"
          style={{ borderColor: COLORS.peach }}
        />
      </div>
      {chips.length > 0 ? (
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => {
          const active = chip === c.value;
          return (
            <button
              key={c.value}
              type="button"
              onClick={() => onChip(c.value)}
              aria-pressed={active}
              className="rounded-full border px-3 py-1 text-xs font-semibold"
              style={
                active
                  ? { backgroundColor: COLORS.coral, borderColor: COLORS.coral, color: "#fff" }
                  : { backgroundColor: "#fff", borderColor: COLORS.peach, color: "#7A6254" }
              }
            >
              {c.label}
            </button>
          );
        })}
      </div>
      ) : null}
    </div>
  );
}

// A default-collapsed "Past (n)" section so finished/resolved rows tuck away below the active
// ones. `open` is controlled by the parent (a search forces it open so a past match still
// surfaces). Not rendered at all when there are no past rows.
function PastSection({ label, count, open, onToggle, children }) {
  const { t } = useProviderCopy(adoptionCopy);
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-lg px-1 py-2 text-sm font-semibold text-[#7A6254]"
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <span>
          {label ?? t.past} ({count})
        </span>
      </button>
      {open ? <div className="mt-2 space-y-3">{children}</div> : null}
    </div>
  );
}

const DOG_CHIP_VALUES = ["all", "available", "pending", "adopted"];

// Order applications within a dog: open (submitted/under_review) first, then approved, then
// declined; newest first within each rank. So a shelter sees who still needs a decision on top and
// declined applicants sink to the bottom (ticket A4).
function applicationRank(status) {
  if (status === "approved") return 1;
  if (status === "declined") return 2;
  return 0; // submitted / under_review / anything still open
}

// Reorganize the flat application list into per-dog sections (ticket A4). Each section carries the
// dog's name/breed/listing status + its applications (ranked). Sections are ordered by the count of
// still-open applications (most needing attention first), then by most-recent activity.
function groupApplicationsByDog(apps) {
  const map = new Map();
  for (const a of apps) {
    const key = a.listing_id == null ? `app-${a.id}` : `listing-${a.listing_id}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        listingId: a.listing_id ?? null,
        listingName: a.listing_name || null,
        listingBreed: a.listing_breed || null,
        listingStatus: a.listing_status || null,
        apps: [],
      });
    }
    map.get(key).apps.push(a);
  }
  const groups = Array.from(map.values());
  for (const g of groups) {
    g.apps.sort((a, b) => {
      const r = applicationRank(a.status) - applicationRank(b.status);
      if (r !== 0) return r;
      return (
        new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
    });
    g.openCount = g.apps.filter((a) => applicationRank(a.status) === 0).length;
    g.lastActivity = g.apps.reduce(
      (max, a) => Math.max(max, new Date(a.created_at || 0).getTime()),
      0,
    );
  }
  groups.sort(
    (a, b) => b.openCount - a.openCount || b.lastActivity - a.lastActivity,
  );
  return groups;
}

function ListingList({ providerId }) {
  const { data: listings, isLoading, isError, error } = useAdoptableListings(providerId);
  const update = useUpdateAdoptableListing(providerId);
  const del = useDeleteAdoptableListing(providerId);
  const relist = useRelistAdoptableListing(providerId);
  const { t, lang } = useProviderCopy(adoptionCopy);
  const failed = (err, fallback) => serverErrorMessage(err, lang, fallback, adoptionCopy);
  const [editingMedia, setEditingMedia] = useState(null); // the listing whose media is open
  const [query, setQuery] = useState(""); // fast type-search over name + breed
  const [chip, setChip] = useState("all"); // status filter chip
  const [pastOpen, setPastOpen] = useState(false); // Past (adopted) section collapsed by default

  const putBackUp = (listing) =>
    relist.mutate(listing.id, {
      onSuccess: (data) => {
        toast.success(
          data?.reopened_application_ids?.length
            ? t.listing.backUpReopened
            : t.listing.backUp,
        );
      },
      onError: (err) => toast.error(failed(err, t.listing.relistFailed)),
    });

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-[#7A6254]">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
        {t.listing.loading}
      </div>
    );
  }
  if (isError) {
    return <p className="py-8 text-sm text-[#B4452F]">{failed(error, t.listing.loadFailed)}</p>;
  }
  // No dogs at all → the original onboarding empty state (distinct from "nothing matched a
  // search/filter", which shows below only once some dogs exist).
  if (!listings || listings.length === 0) {
    return <EmptyCard title={t.listing.emptyTitle} body={t.listing.emptyBody} />;
  }

  const q = query.trim().toLowerCase();
  const matchesSearch = (l) =>
    !q || [l.name, l.breed].some((f) => (f || "").toLowerCase().includes(q));
  const matchesChip = (l) => chip === "all" || l.status === chip;
  const filtered = listings.filter((l) => matchesSearch(l) && matchesChip(l));

  // Active = still adoptable (available / pending); Past = adopted (finished).
  const isPast = (l) => l.status === "adopted";
  const active = filtered.filter((l) => !isPast(l));
  const past = filtered.filter(isPast);

  const row = (l) => (
    <ListingRow
      key={l.id}
      listing={l}
      onEdit={() => setEditingMedia(l)}
      onRemove={() => del.mutate(l.id)}
      onRelist={() => putBackUp(l)}
      relistPending={relist.isPending}
    />
  );

  const modal = editingMedia ? (
    <ListingEditModal
      listing={editingMedia}
      saving={update.isPending}
      onClose={() => setEditingMedia(null)}
      onSave={(patch) =>
        update.mutate(
          { listingId: editingMedia.id, ...patch },
          {
            onSuccess: () => {
              toast.success(t.listing.updated);
              setEditingMedia(null);
            },
            onError: (err) => toast.error(failed(err, t.listing.saveFailed)),
          },
        )
      }
    />
  ) : null;

  const toolbar = (
    <FilterBar
      query={query}
      onQuery={setQuery}
      searchPlaceholder={t.listing.searchPlaceholder}
      searchLabel={t.listing.searchAria}
      chips={DOG_CHIP_VALUES.map((value) => ({ value, label: t.chips[value] }))}
      chip={chip}
      onChip={setChip}
    />
  );

  // A specific status chip → a single flat, fully-visible list of just those (so picking
  // "Adopted" pulls the finished ones straight into view instead of hiding them). "All" →
  // the active/past split with the collapsed Past section.
  if (chip !== "all") {
    return (
      <div>
        {toolbar}
        {filtered.length === 0 ? (
          <EmptyCard title={t.listing.noMatchTitle} body={t.listing.noMatchBody} />
        ) : (
          <div className="space-y-3">{filtered.map(row)}</div>
        )}
        {modal}
      </div>
    );
  }

  return (
    <div>
      {toolbar}
      {filtered.length === 0 ? (
        <EmptyCard title={t.listing.noMatchTitle} body={t.listing.noMatchBody} />
      ) : (
        <>
          {active.length > 0 ? <div className="space-y-3">{active.map(row)}</div> : null}
          {past.length > 0 ? (
            <PastSection
              count={past.length}
              open={pastOpen || q !== ""}
              onToggle={() => setPastOpen((o) => !o)}
            >
              {past.map(row)}
            </PastSection>
          ) : null}
        </>
      )}
      {modal}
    </div>
  );
}

// One adoptable-dog row. Extracted so the Active and Past groups map the same markup. Adopted
// rows dim and lose Edit/Remove (they're finished) but keep "Put back up" to re-list them.
function ListingRow({ listing: l, onEdit, onRemove, onRelist, relistPending }) {
  const { t, lang } = useProviderCopy(adoptionCopy);
  return (
    <div
      className="flex items-center gap-4 rounded-2xl border p-4"
      style={{
        borderColor: COLORS.peach,
        backgroundColor: "#fff",
        opacity: l.status === "adopted" ? 0.6 : 1,
      }}
    >
      <div
        className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl"
        style={{ backgroundColor: COLORS.sand }}
      >
        {Array.isArray(l.photo_urls) && l.photo_urls[0] ? (
          <img src={l.photo_urls[0]} alt={l.name} className="h-full w-full object-cover" />
        ) : (
          <Dog className="h-5 w-5" style={{ color: COLORS.coral }} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold text-[#3B241B]">{l.name}</span>
          <StatusTag status={l.status} />
        </div>
        <p className="text-sm text-[#7A6254]">
          {[
            l.breed,
            money(l.adoption_fee_cents, l.currency, lang),
            (l.photo_urls?.length || 0) > 0
              ? plural(t.listing.photos, l.photo_urls.length, lang)
              : null,
            l.video_url ? t.listing.video : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {l.status !== "adopted" ? (
          <>
            <button
              onClick={onEdit}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{ color: "#3B241B" }}
            >
              <ImageIcon className="h-3.5 w-3.5" /> {t.listing.edit}
            </button>
            <button
              onClick={onRemove}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{ color: COLORS.terracotta }}
            >
              {t.listing.remove}
            </button>
          </>
        ) : null}
        {l.status !== "available" ? (
          <button
            onClick={onRelist}
            disabled={relistPending}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
            style={{ color: "#3FA34D" }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> {t.listing.putBackUp}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// Edit an EXISTING listing (ticket 2.91) — the info the business wrote (name, breed, fee, story,
// status) AND its media (photos: reorder/remove, first = cover; intro video), all PREFILLED from
// the saved listing so the business can review what it posted and change it. Saves the whole set
// via the existing useUpdateAdoptableListing PATCH (which COALESCEs unspecified fields). Previously
// only media was editable, so a business couldn't fix a name/story/fee or see the info it wrote.
function ListingEditModal({ listing, onClose, onSave, saving }) {
  const { t, lang } = useProviderCopy(adoptionCopy);
  const [name, setName] = useState(listing.name || "");
  const [breed, setBreed] = useState(listing.breed || "");
  const [ageYears, setAgeYears] = useState(
    listing.age_years != null ? String(listing.age_years) : "",
  );
  const [ageMonths, setAgeMonths] = useState(
    listing.age_months != null ? String(listing.age_months) : "",
  );
  const [fee, setFee] = useState(centsToInput(listing.adoption_fee_cents, lang));
  const [story, setStory] = useState(listing.story || "");
  const [status, setStatus] = useState(listing.status || "available");
  const [photos, setPhotos] = useState(
    Array.isArray(listing.photo_urls) ? listing.photo_urls : [],
  );
  const [videoUrl, setVideoUrl] = useState(listing.video_url || null);
  const [questions, setQuestions] = useState(
    Array.isArray(listing.application_questions)
      ? listing.application_questions.filter((q) => typeof q === "string")
      : [],
  );

  const save = () => {
    if (!name.trim()) {
      toast.error(t.form.nameRequired);
      return;
    }
    const age = parseAge(ageYears, ageMonths);
    if (!age.ok) {
      toast.error(t.age[age.error]);
      return;
    }
    const feeAmount = dollarsToCents(fee, lang);
    if (feeAmount.error) {
      toast.error(feeAmount.error);
      return;
    }
    onSave({
      name: name.trim(),
      breed: breed.trim() || null,
      // Always sent (value or null) so clearing the field clears the stored age.
      age_years: age.age_years,
      age_months: age.age_months,
      adoption_fee_cents: feeAmount.cents ?? 0,
      // Empty string clears the story (PATCH COALESCE keeps a field only when null is sent).
      story: story,
      status,
      photo_urls: photos,
      video_url: videoUrl || null,
      application_questions: questions,
    });
  };

  const inputCls =
    "w-full rounded-lg border px-3 py-2 text-sm text-[#3B241B] outline-none";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={fill(t.edit.title, { name: listing.name })}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-7 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[#3B241B]">{fill(t.edit.title, { name: listing.name })}</h2>
          <button type="button" onClick={onClose} aria-label={t.edit.close} className="p-1.5 text-[#7A6254]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3">
          <label className="block text-sm font-semibold text-[#3B241B]">
            {t.edit.name}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`mt-1 ${inputCls}`}
              style={{ borderColor: COLORS.peach }}
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#3B241B]">
              {t.edit.breed}
              <input
                value={breed}
                onChange={(e) => setBreed(e.target.value)}
                className={`mt-1 ${inputCls}`}
                style={{ borderColor: COLORS.peach }}
              />
            </label>
            <label className="block text-sm font-semibold text-[#3B241B]">
              {t.edit.fee}
              <input
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                inputMode="decimal"
                placeholder={t.edit.feePlaceholder}
                className={`mt-1 ${inputCls}`}
                style={{ borderColor: COLORS.peach }}
              />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#3B241B]">
              {t.edit.ageYears}
              <input
                value={ageYears}
                onChange={(e) => setAgeYears(e.target.value)}
                inputMode="numeric"
                placeholder={t.edit.ageYearsPlaceholder}
                className={`mt-1 ${inputCls}`}
                style={{ borderColor: COLORS.peach }}
              />
            </label>
            <label className="block text-sm font-semibold text-[#3B241B]">
              {t.edit.ageMonths}
              <input
                value={ageMonths}
                onChange={(e) => setAgeMonths(e.target.value)}
                inputMode="numeric"
                placeholder={t.edit.ageMonthsPlaceholder}
                className={`mt-1 ${inputCls}`}
                style={{ borderColor: COLORS.peach }}
              />
            </label>
          </div>
          <label className="block text-sm font-semibold text-[#3B241B]">
            {t.edit.story}
            <textarea
              value={story}
              onChange={(e) => setStory(e.target.value)}
              rows={3}
              className={`mt-1 resize-y ${inputCls}`}
              style={{ borderColor: COLORS.peach }}
            />
          </label>
          <label className="block text-sm font-semibold text-[#3B241B]">
            {t.edit.status}
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label={t.edit.statusAria}
              className={`mt-1 ${inputCls}`}
              style={{ borderColor: COLORS.peach }}
            >
              <option value="available">{t.status.available}</option>
              <option value="pending">{t.status.pending}</option>
              <option value="adopted">{t.status.adopted}</option>
            </select>
          </label>
        </div>

        <div className="mt-4">
          <ImageUploader value={photos} onChange={setPhotos} label={t.form.photosLabel} />
        </div>
        <div className="mt-4">
          <VideoUploader value={videoUrl} onChange={setVideoUrl} />
        </div>

        <div className="mt-4">
          <QuestionsEditor questions={questions} onChange={setQuestions} />
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border-2 px-4 py-2.5 text-sm font-bold text-[#7A6254]"
            style={{ borderColor: COLORS.peach }}
          >
            {t.edit.cancel}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            style={{ backgroundColor: COLORS.coral }}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t.edit.save}
          </button>
        </div>
      </div>
    </div>
  );
}

function ApplicationList({ providerId }) {
  const { data: apps, isLoading, isError, error } = useAdoptionApplications(providerId);
  const review = useReviewAdoptionApplication(providerId);
  const openThread = useOpenAdoptionApplicantThread(providerId);
  const navigate = useNavigate();
  const { t, lang } = useProviderCopy(adoptionCopy);
  const failed = (err, fallback) => serverErrorMessage(err, lang, fallback, adoptionCopy);
  const [query, setQuery] = useState(""); // fast type-search over applicant + email + dog name

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-[#7A6254]">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
        {t.applications.loading}
      </div>
    );
  }
  if (isError) {
    return <p className="py-8 text-sm text-[#B4452F]">{failed(error, t.applications.loadFailed)}</p>;
  }
  // No applications at all → the original empty state (distinct from "nothing matched").
  if (!apps || apps.length === 0) {
    return <EmptyCard title={t.applications.emptyTitle} body={t.applications.emptyBody} />;
  }

  const act = async (applicationId, status) => {
    try {
      await review.mutateAsync({ applicationId, status });
      const done = {
        approved: t.applications.approvedToast,
        under_review: t.applications.underReviewToast,
        declined: t.applications.declinedToast,
      };
      toast.success(done[status]);
    } catch (err) {
      toast.error(failed(err, t.applications.updateFailed));
    }
  };

  // Open (or reuse) the applicant's chat thread and jump to it (ticket A4). Idempotent server-side,
  // so a double-click just reuses the same thread. A failed open surfaces a toast, never a crash.
  const message = async (applicationId) => {
    try {
      const { thread } = await openThread.mutateAsync({ applicationId });
      if (thread?.id != null) navigate(`/provider/chats?thread=${thread.id}`);
    } catch (err) {
      toast.error(failed(err, t.applications.chatFailed));
    }
  };

  const q = query.trim().toLowerCase();
  const matchesSearch = (a) =>
    !q ||
    [a.applicant_name, a.applicant_email, a.listing_name].some((f) =>
      (f || "").toLowerCase().includes(q),
    );
  const filtered = apps.filter(matchesSearch);
  const groups = groupApplicationsByDog(filtered);

  return (
    <div>
      <FilterBar
        query={query}
        onQuery={setQuery}
        searchPlaceholder={t.applications.searchPlaceholder}
        searchLabel={t.applications.searchAria}
      />
      {filtered.length === 0 ? (
        <EmptyCard title={t.applications.noMatchTitle} body={t.applications.noMatchBody} />
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <DogApplicationGroup
              key={g.key}
              group={g}
              onAct={act}
              onMessage={message}
              messaging={openThread.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// One per-dog section of applications (ticket A4): a header naming the dog (name + breed + its
// listing status + how many applications) over that dog's ranked application cards.
function DogApplicationGroup({ group, onAct, onMessage, messaging }) {
  const { t, lang } = useProviderCopy(adoptionCopy);
  const n = group.apps.length;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Dog className="h-4 w-4" style={{ color: COLORS.coral }} />
        <span className="font-semibold text-[#3B241B]">
          {group.listingName || t.applications.dogHeadingFallback}
        </span>
        {group.listingBreed ? (
          <span className="text-sm text-[#7A6254]">{group.listingBreed}</span>
        ) : null}
        {group.listingStatus ? <StatusTag status={group.listingStatus} /> : null}
        <span className="text-xs text-[#7A6254]">
          {plural(t.applications.count, n, lang)}
        </span>
      </div>
      <div className="space-y-3">
        {group.apps.map((a) => (
          <ApplicationCard
            key={a.id}
            app={a}
            onAct={onAct}
            onMessage={onMessage}
            messaging={messaging}
          />
        ))}
      </div>
    </div>
  );
}

// One application card. Open (submitted/under_review) cards keep the review actions; decided
// (approved/declined) cards drop them. Every card — decided or not — keeps a Message button so the
// shelter can always reach the applicant (ticket A4).
function ApplicationCard({ app: a, onAct, onMessage, messaging }) {
  const { t } = useProviderCopy(adoptionCopy);
  const decided = a.status === "approved" || a.status === "declined";
  return (
    <div
      className="rounded-2xl border p-4"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-[#3B241B]">
          {a.applicant_name || fill(t.applications.applicantFallback, { id: a.applicant_owner_user_id })} →{" "}
          {a.listing_name || t.applications.dogFallback}
        </span>
        <StatusTag status={a.status} />
      </div>
      {a.applicant_email ? (
        <p className="mt-0.5 text-xs text-[#7A6254]">
          <a href={`mailto:${a.applicant_email}`} className="underline">
            {a.applicant_email}
          </a>
        </p>
      ) : null}
      <AnswerLines answers={a.answers} />
      <div className="mt-3 flex flex-wrap gap-2">
        {!decided ? (
          <>
            <button
              onClick={() => onAct(a.id, "under_review")}
              className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
              style={{ borderColor: COLORS.peach, color: "#3B241B" }}
            >
              {t.applications.markUnderReview}
            </button>
            <button
              onClick={() => onAct(a.id, "approved")}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
              style={{ backgroundColor: "#3FA34D" }}
            >
              <Check className="h-3.5 w-3.5" /> {t.applications.approve}
            </button>
            <button
              onClick={() => onAct(a.id, "declined")}
              className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold"
              style={{ borderColor: COLORS.peach, color: COLORS.terracotta }}
            >
              <X className="h-3.5 w-3.5" /> {t.applications.decline}
            </button>
          </>
        ) : null}
        <button
          onClick={() => onMessage(a.id)}
          disabled={messaging}
          className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
          style={{ borderColor: COLORS.peach, color: "#3B241B" }}
        >
          <MessageSquare className="h-3.5 w-3.5" /> {t.applications.message}
        </button>
      </div>
    </div>
  );
}

function StatusTag({ status }) {
  const { t } = useProviderCopy(adoptionCopy);
  const colors = {
    available: "#3FA34D",
    pending: COLORS.coral,
    adopted: COLORS.mutedBrown,
    submitted: COLORS.mutedBrown,
    under_review: COLORS.coral,
    approved: "#3FA34D",
    declined: COLORS.terracotta,
  };
  const color = colors[status] || COLORS.mutedBrown;
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[10px] font-bold"
      style={{ backgroundColor: color + "22", color }}
    >
      {t.status[status] ?? status}
    </span>
  );
}

function EmptyCard({ title, body }) {
  return (
    <div
      className="rounded-2xl border p-8 text-center"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      <PawPrint className="mx-auto h-8 w-8" style={{ color: COLORS.mutedBrown }} />
      <p className="mt-3 font-semibold text-[#3B241B]">{title}</p>
      <p className="mt-1 text-sm text-[#7A6254]">{body}</p>
    </div>
  );
}
