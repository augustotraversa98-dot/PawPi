import { useEffect, useRef, useState } from "react";
import { Store, Loader2, Send, Trash2, ImageIcon, Eye, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import {
  useProvider,
  useUpdateProviderProfile,
  useProviderPosts,
  useCreateProviderPost,
  useUpdateProviderPost,
  useDeleteProviderPost,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import storefrontCopy from "../i18n/storefront";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import ImageUploader from "./ImageUploader";
import VideoUploader from "./VideoUploader";
import StorefrontPreview from "./StorefrontPreview";
import StoreHub from "./StoreHub";

// /provider/storefront — the provider's STOREFRONT composer (ticket 2.22). Set the
// cover banner, compose posts (text + images via Storage), and list/delete posts.
// What's published here is exactly what owners see on the public storefront
// (services/items/reviews come from their own sections). Real data only — empty
// states where there's nothing.
export default function ProviderStorefront({ providerId }) {
  const { t } = useProviderCopy(storefrontCopy);
  // Two views of the storefront: EDIT (cover + posts composer, existing) and a read-only
  // "View as customer" preview (Phase 2b) that renders the store as a customer sees it.
  const [view, setView] = useState("edit");
  // The post currently being edited (null = compose a new one). Lifted here so the post list's
  // Edit button prefills the shared composer above it.
  const [editing, setEditing] = useState(null);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 md:px-6 md:py-8">
      <div className="mb-6 flex items-center gap-3">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: COLORS.peach }}
        >
          <Store className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
        </div>
      </div>

      {/* One hub for everything customers see (services, products, address, website, cover and posts). */}
      <StoreHub providerId={providerId} />

      <h2 id="publicaciones" className="mb-3 mt-10 scroll-mt-20 text-lg font-bold text-[#3B241B]">
        {t.postsSection}
      </h2>

      {/* Edit vs. read-only customer preview. */}
      <div className="mb-6 inline-flex rounded-xl border p-1" style={{ borderColor: COLORS.peach }}>
        <ViewTab active={view === "edit"} onClick={() => setView("edit")} Icon={Pencil}>
          {t.views.edit}
        </ViewTab>
        <ViewTab active={view === "preview"} onClick={() => setView("preview")} Icon={Eye}>
          {t.views.preview}
        </ViewTab>
      </div>

      {view === "preview" ? (
        <StorefrontPreview providerId={providerId} />
      ) : (
        <>
          <CoverEditor providerId={providerId} />
          <ComposePost
            providerId={providerId}
            editing={editing}
            onDone={() => setEditing(null)}
          />

          <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wide text-[#7A6254]">
            {t.posts.heading}
          </h2>
          <PostList
            providerId={providerId}
            editingId={editing?.id ?? null}
            onEdit={setEditing}
          />
        </>
      )}
    </div>
  );
}

function ViewTab({ active, onClick, Icon, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
      style={{
        backgroundColor: active ? COLORS.coral : "transparent",
        color: active ? "#fff" : "#7A6254",
      }}
    >
      <Icon className="h-4 w-4" />
      {children}
    </button>
  );
}

function CoverEditor({ providerId }) {
  const { t, lang } = useProviderCopy(storefrontCopy);
  const { data, isLoading } = useProvider(providerId);
  const update = useUpdateProviderProfile(providerId);
  const cover = data?.provider?.cover_image_url;
  const value = cover ? [cover] : [];

  const onChange = async (next) => {
    try {
      await update.mutateAsync({ cover_image_url: next[0] ?? null });
      toast.success(next[0] ? t.cover.updated : t.cover.removed);
    } catch (err) {
      toast.error(serverErrorMessage(err, lang, t.cover.failed, storefrontCopy));
    }
  };

  return (
    <div
      className="mb-6 rounded-2xl border p-4"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      {isLoading ? (
        <div className="flex items-center gap-2 text-[#7A6254]">
          <Loader2 className="h-4 w-4 animate-spin" style={{ color: COLORS.coral }} />
          {t.loading}
        </div>
      ) : (
        <ImageUploader label={t.cover.label} value={value} onChange={onChange} max={1} />
      )}
    </div>
  );
}

function ComposePost({ providerId, editing, onDone }) {
  const { t, lang } = useProviderCopy(storefrontCopy);
  const create = useCreateProviderPost(providerId);
  const update = useUpdateProviderPost(providerId);
  const [body, setBody] = useState("");
  const [images, setImages] = useState([]);
  // A post is EITHER a photo post or a video moment (mirrors the pet daily-moment rule). `video`
  // holds the uploaded video URL; when set, the photo uploader hides and vice-versa. `videoThumb`
  // carries an existing poster frame when editing (web can't generate one on upload).
  const [video, setVideo] = useState(null);
  const [videoThumb, setVideoThumb] = useState(null);
  const formRef = useRef(null);
  const isEditing = editing != null;

  // Prefill (and scroll to) the composer whenever a different post is chosen for editing;
  // clear it when editing ends. Keyed on the post id so re-selecting the same post is a no-op.
  useEffect(() => {
    if (editing) {
      setBody(editing.body ?? "");
      const isVideo = editing.media_type === "video" && editing.video_url;
      setVideo(isVideo ? editing.video_url : null);
      setVideoThumb(isVideo ? (editing.video_thumbnail_url ?? null) : null);
      setImages(
        isVideo
          ? []
          : Array.isArray(editing.image_urls)
            ? editing.image_urls
            : [],
      );
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      setBody("");
      setImages([]);
      setVideo(null);
      setVideoThumb(null);
    }
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Replacing the video drops any stale poster (it belonged to the old file); removing it clears both.
  const onVideoChange = (url) => {
    setVideo(url || null);
    if (!url || url !== editing?.video_url) setVideoThumb(null);
    else setVideoThumb(editing?.video_thumbnail_url ?? null);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (body.trim().length === 0 && images.length === 0 && !video) {
      toast.error(t.compose.empty);
      return;
    }
    // Video moment vs. photo post — exactly one media kind per post.
    const payload = video
      ? {
          body: body.trim(),
          image_urls: [],
          media_type: "video",
          video_url: video,
          video_thumbnail_url: videoThumb,
        }
      : { body: body.trim(), image_urls: images, media_type: "image" };
    try {
      if (isEditing) {
        await update.mutateAsync({ postId: editing.id, ...payload });
        toast.success(t.compose.updated);
        onDone?.();
      } else {
        await create.mutateAsync(payload);
        toast.success(t.compose.posted);
        setBody("");
        setImages([]);
        setVideo(null);
        setVideoThumb(null);
      }
    } catch (err) {
      const fallback = isEditing ? t.compose.updateFailed : t.compose.postFailed;
      toast.error(serverErrorMessage(err, lang, fallback, storefrontCopy));
    }
  };

  const pending = isEditing ? update.isPending : create.isPending;

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      className="rounded-2xl border p-4"
      style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
    >
      {isEditing && (
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#7A6254]">
          {t.compose.editing}
        </p>
      )}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        placeholder={t.compose.placeholder}
        className="w-full resize-y rounded-lg border px-3 py-2 text-sm"
        style={{ borderColor: COLORS.peach }}
      />
      {/* A post is either photos OR one video moment — show one path at a time so it's unambiguous. */}
      {!video && (
        <div className="mt-3">
          <ImageUploader label={t.compose.photos} value={images} onChange={setImages} />
        </div>
      )}
      {images.length === 0 && (
        <div className="mt-3">
          <VideoUploader label={t.compose.video} value={video} onChange={onVideoChange} />
        </div>
      )}
      <div className="mt-4 flex items-center gap-2">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: COLORS.coral }}
        >
          <Send className="h-4 w-4" />
          {isEditing
            ? pending
              ? t.compose.saving
              : t.compose.save
            : pending
              ? t.compose.posting
              : t.compose.post}
        </button>
        {isEditing && (
          <button
            type="button"
            onClick={() => onDone?.()}
            className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold text-[#7A6254]"
            style={{ borderColor: COLORS.peach }}
          >
            <X className="h-4 w-4" />
            {t.compose.cancel}
          </button>
        )}
      </div>
    </form>
  );
}

function PostList({ providerId, editingId, onEdit }) {
  const { t, lang } = useProviderCopy(storefrontCopy);
  const { data: posts, isLoading, isError, error } = useProviderPosts(providerId);
  const del = useDeleteProviderPost(providerId);

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-[#7A6254]">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
        {t.posts.loading}
      </div>
    );
  }
  if (isError) {
    return (
      <p className="py-8 text-sm text-[#B4452F]">
        {serverErrorMessage(error, lang, t.posts.loadFailed, storefrontCopy)}
      </p>
    );
  }
  if (!posts || posts.length === 0) {
    return (
      <div
        className="rounded-2xl border p-8 text-center"
        style={{ borderColor: COLORS.peach, backgroundColor: "#fff" }}
      >
        <Store className="mx-auto h-8 w-8" style={{ color: COLORS.terracotta }} />
        <p className="mt-3 font-semibold text-[#3B241B]">{t.posts.emptyTitle}</p>
        <p className="mt-1 text-sm text-[#7A6254]">{t.posts.emptyBody}</p>
      </div>
    );
  }

  const remove = (id) => {
    if (window.confirm(t.posts.confirmDelete)) {
      del.mutate(id, {
        onSuccess: () => toast.success(t.posts.deleted),
        onError: (err) =>
          toast.error(serverErrorMessage(err, lang, t.posts.deleteFailed, storefrontCopy)),
      });
    }
  };

  return (
    <div className="space-y-3">
      {posts.map((p) => (
        <div
          key={p.id}
          className="rounded-2xl border p-4"
          style={{
            borderColor: p.id === editingId ? COLORS.coral : COLORS.peach,
            backgroundColor: "#fff",
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              {p.body ? (
                <p className="whitespace-pre-wrap text-sm text-[#3B241B]">{p.body}</p>
              ) : (
                <p className="inline-flex items-center gap-1 text-sm text-[#7A6254]">
                  <ImageIcon className="h-4 w-4" /> {t.posts.photoPost}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => onEdit?.(p)}
                aria-label={t.posts.editAria}
                className="rounded-lg p-1.5 text-[#7A6254] hover:bg-[#FFF7EF]"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                onClick={() => remove(p.id)}
                aria-label={t.posts.deleteAria}
                className="rounded-lg p-1.5 text-[#B4452F] hover:bg-[#FBE6E4]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
          {Array.isArray(p.image_urls) && p.image_urls.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {p.image_urls.map((url, i) => (
                <img
                  key={`${p.id}-${i}`}
                  src={url}
                  alt={fill(t.posts.imageAlt, { id: p.id, position: i + 1 })}
                  className="h-20 w-20 rounded-lg object-cover"
                  style={{ backgroundColor: COLORS.cream }}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
