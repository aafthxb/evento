"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, ImagePlus, Loader2, Plus, Trash2 } from "lucide-react";

import { RichTextEditor } from "@/components/RichTextEditor";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  CAMPUS_VENUES,
  DEFAULT_TIMEZONE,
  TIMEZONE_OPTIONS,
} from "@/config/brand";
import {
  ApiError,
  eventsApi,
  ticketsApi,
  upiPoolApi,
  type AttendanceMode,
  type EventDetail,
  type EventMode,
  type EventStatusAction,
  type EventTicket,
  type EventUpiAccount,
  type MediaLinkItem,
} from "@/lib/api";
import { emitDataSync } from "@/lib/dataSync";
import { prepareImageForUpload } from "@/lib/imageCompression";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  GENERAL_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

interface EventSnapshotInput {
  title: string;
  slug: string;
  descriptionHtml: string;
  bannerUrl: string;
  logoUrl: string;
  eventMode: EventMode;
  venue: string;
  venueDetails: string;
  meetingUrl: string;
  startAt: string;
  endAt: string;
  tz: string;
  regOpenAt: string;
  regCloseAt: string;
  isRegClosed: boolean;
  whatsapp: string;
  instagram: string;
  phone: string;
  website: string;
  mediaLinks: MediaLinkItem[];
  maxSeats: string;
  enableWaitlist: boolean;
  attendanceMode: AttendanceMode;
  isPaid: boolean;
  registrationFee: string;
}

function normalizeRichHtml(html: string): string {
  const trimmed = html.trim();
  return trimmed === "<p></p>" ? "" : trimmed;
}

function normalizeMaxSeats(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return trimmed;
  return String(Math.floor(parsed));
}

function normalizeFee(isPaid: boolean, value: string): string {
  if (!isPaid) return "0";
  const trimmed = value.trim();
  if (!trimmed) return "0";
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? String(parsed) : trimmed;
}

function serializeEventSnapshot(input: EventSnapshotInput): string {
  return JSON.stringify({
    title: input.title.trim(),
    slug: input.slug.trim(),
    description_rich_html: normalizeRichHtml(input.descriptionHtml),
    banner_url: input.bannerUrl.trim(),
    logo_url: input.logoUrl.trim(),
    event_mode: input.eventMode,
    venue: input.eventMode === "in_person" ? input.venue.trim() : "",
    venue_details: input.venueDetails.trim(),
    meeting_url: input.eventMode === "online" ? input.meetingUrl.trim() : "",
    start_at: input.startAt.trim(),
    end_at: input.endAt.trim(),
    timezone: input.tz.trim() || DEFAULT_TIMEZONE,
    reg_open_at: input.regOpenAt.trim(),
    reg_close_at: input.regCloseAt.trim(),
    is_registration_closed: Boolean(input.isRegClosed),
    social_links_json: {
      whatsapp: input.whatsapp.trim(),
      instagram: input.instagram.trim(),
      phone: input.phone.trim(),
      website: input.website.trim(),
    },
    media_links_json: input.mediaLinks.map((m) => ({
      label: (m.label || "").trim(),
      url: (m.url || "").trim(),
      type: (m.type || "").trim(),
    })),
    max_seats: normalizeMaxSeats(input.maxSeats),
    enable_waitlist: Boolean(input.enableWaitlist),
    attendance_mode: input.attendanceMode,
    is_paid: Boolean(input.isPaid),
    registration_fee: normalizeFee(input.isPaid, input.registrationFee),
  });
}

function ToggleRow({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-2 focus-visible:outline-none ${
        disabled ? "opacity-60 cursor-not-allowed" : ""
      }`}
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors ${
          checked ? "bg-primary" : "bg-border-strong"
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </span>
      <span className="font-label text-label-sm text-on-surface">{label}</span>
    </button>
  );
}

const SAVED_CONFIRMATION_MS = 2000;

interface EventEditorProps {
  event: EventDetail;
  onUpdated: (updated: EventDetail) => void;
  readOnly?: boolean;
  pendingStatusAction?: EventStatusAction | null;
  onRequestComplete?: () => void;
}

export function EventEditor({
  event,
  onUpdated,
  readOnly = false,
  pendingStatusAction = null,
  onRequestComplete,
}: EventEditorProps) {
  const router = useRouter();
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialIsPresetVenue = CAMPUS_VENUES.slice(0, -1).includes(event.venue);
  const initialVenuePreset = initialIsPresetVenue
    ? event.venue
    : event.venue
      ? "Other / Custom"
      : CAMPUS_VENUES[0];
  const initialCustomVenue = initialIsPresetVenue ? "" : event.venue || "";
  const initialVenue =
    event.event_mode === "in_person"
      ? initialVenuePreset === "Other / Custom"
        ? initialCustomVenue.trim()
        : initialVenuePreset
      : "";
  const initialStartAt = toLocalInput(event.start_at);
  const initialEndAt = toLocalInput(event.end_at);
  const initialTz = event.timezone || DEFAULT_TIMEZONE;
  const initialRegOpenAt = toLocalInput(event.reg_open_at);
  const initialRegCloseAt = toLocalInput(event.reg_close_at);
  const initialMediaLinks = event.media_links_json || [];
  const initialMaxSeats = event.max_seats ? String(event.max_seats) : "";
  const initialFee = String(Number(event.registration_fee || 0));

  const [title, setTitle] = useState(event.title);
  const [slug, setSlug] = useState(event.slug);
  const [bannerUrl, setBannerUrl] = useState(event.banner_url || "");
  const [bannerPreview, setBannerPreview] = useState(event.banner_url || "");
  const [logoUrl, setLogoUrl] = useState(event.logo_url || "");
  const [logoPreview, setLogoPreview] = useState(event.logo_url || "");
  const [descriptionHtml, setDescriptionHtml] = useState(event.description_rich_html || "");

  const [startAt, setStartAt] = useState(initialStartAt);
  const [endAt, setEndAt] = useState(initialEndAt);
  const [tz, setTz] = useState(initialTz);
  const [regOpenAt, setRegOpenAt] = useState(initialRegOpenAt);
  const [regCloseAt, setRegCloseAt] = useState(initialRegCloseAt);

  const [eventMode, setEventMode] = useState<EventMode>(event.event_mode);
  const [venuePreset, setVenuePreset] = useState(initialVenuePreset);
  const [customVenue, setCustomVenue] = useState(initialCustomVenue);
  const [venueDetails, setVenueDetails] = useState(event.venue_details || "");
  const [meetingUrl, setMeetingUrl] = useState(event.meeting_url || "");

  const [whatsapp, setWhatsapp] = useState(event.social_links_json?.whatsapp || "");
  const [instagram, setInstagram] = useState(event.social_links_json?.instagram || "");
  const [phone, setPhone] = useState(event.social_links_json?.phone || "");
  const [website, setWebsite] = useState(event.social_links_json?.website || "");

  const [mediaLinks, setMediaLinks] = useState<MediaLinkItem[]>(initialMediaLinks);

  const [maxSeats, setMaxSeats] = useState(initialMaxSeats);
  const [enableWaitlist, setEnableWaitlist] = useState(event.enable_waitlist);
  const [attendanceMode, setAttendanceMode] = useState<AttendanceMode>(event.attendance_mode);
  const [isRegClosed, setIsRegClosed] = useState(event.is_registration_closed);
  const [isPaid, setIsPaid] = useState(event.is_paid);
  const [registrationFee, setRegistrationFee] = useState(initialFee);

  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeEventSnapshot({
      title: event.title,
      slug: event.slug,
      descriptionHtml: event.description_rich_html || "",
      bannerUrl: event.banner_url || "",
      logoUrl: event.logo_url || "",
      eventMode: event.event_mode,
      venue: initialVenue,
      venueDetails: event.venue_details || "",
      meetingUrl: event.meeting_url || "",
      startAt: initialStartAt,
      endAt: initialEndAt,
      tz: initialTz,
      regOpenAt: initialRegOpenAt,
      regCloseAt: initialRegCloseAt,
      isRegClosed: event.is_registration_closed,
      whatsapp: event.social_links_json?.whatsapp || "",
      instagram: event.social_links_json?.instagram || "",
      phone: event.social_links_json?.phone || "",
      website: event.social_links_json?.website || "",
      mediaLinks: initialMediaLinks,
      maxSeats: initialMaxSeats,
      enableWaitlist: event.enable_waitlist,
      attendanceMode: event.attendance_mode,
      isPaid: event.is_paid,
      registrationFee: initialFee,
    })
  );

  const [saving, setSaving] = useState<"draft" | "publish" | null>(null);
  const [showSaved, setShowSaved] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState<"banner" | "logo" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clearSavedTimer = useCallback(() => {
    if (savedTimerRef.current !== null) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  }, []);

  const scheduleSavedConfirmation = useCallback(() => {
    clearSavedTimer();
    setShowSaved(true);
    savedTimerRef.current = setTimeout(() => {
      savedTimerRef.current = null;
      setShowSaved(false);
    }, SAVED_CONFIRMATION_MS);
  }, [clearSavedTimer]);

  useEffect(() => {
    return () => {
      clearSavedTimer();
    };
  }, [clearSavedTimer]);

  const resolvedVenue =
    eventMode === "in_person"
      ? venuePreset === "Other / Custom"
        ? customVenue.trim()
        : venuePreset
      : "";

  const currentSnapshot = useMemo(
    () =>
      serializeEventSnapshot({
        title,
        slug,
        descriptionHtml,
        bannerUrl,
        logoUrl,
        eventMode,
        venue: resolvedVenue,
        venueDetails,
        meetingUrl,
        startAt,
        endAt,
        tz,
        regOpenAt,
        regCloseAt,
        isRegClosed,
        whatsapp,
        instagram,
        phone,
        website,
        mediaLinks,
        maxSeats,
        enableWaitlist,
        attendanceMode,
        isPaid,
        registrationFee,
      }),
    [
      title,
      slug,
      descriptionHtml,
      bannerUrl,
      logoUrl,
      eventMode,
      resolvedVenue,
      venueDetails,
      meetingUrl,
      startAt,
      endAt,
      tz,
      regOpenAt,
      regCloseAt,
      isRegClosed,
      whatsapp,
      instagram,
      phone,
      website,
      mediaLinks,
      maxSeats,
      enableWaitlist,
      attendanceMode,
      isPaid,
      registrationFee,
    ]
  );

  const isSaving = saving !== null;
  const isDirty = currentSnapshot !== savedSnapshot;
  const saveStatusText = isSaving
    ? "Saving..."
    : isDirty
      ? "Unsaved changes"
      : showSaved
        ? "All changes saved"
        : "";

  useEffect(() => {
    if (isDirty) {
      clearSavedTimer();
      setShowSaved(false);
    }
  }, [isDirty, clearSavedTimer]);

  // Paid Event sub-resources (tickets & shared Multi-UPI pool)
  const [tickets, setTickets] = useState<EventTicket[]>(event.tickets || []);
  const [newTierName, setNewTierName] = useState("");
  const [newTierPrice, setNewTierPrice] = useState("0");
  const [newTierCap, setNewTierCap] = useState("");
  const [newTierTeam, setNewTierTeam] = useState("1");

  const [upiAccounts, setUpiAccounts] = useState<EventUpiAccount[]>([]);
  const [newUpiLabel, setNewUpiLabel] = useState("");
  const [newUpiId, setNewUpiId] = useState("");
  const [newUpiLimit, setNewUpiLimit] = useState("18");

  useEffect(() => {
    if (!isPaid) return;
    ticketsApi
      .list(event.id, true)
      .then(setTickets)
      .catch(() => undefined);
    upiPoolApi
      .list(event.id)
      .then(setUpiAccounts)
      .catch(() => undefined);
  }, [event.id, isPaid]);

  const handleAddTier = async () => {
    if (!newTierName.trim()) return;
    setError(null);
    try {
      const created = await ticketsApi.create(event.id, {
        name: newTierName.trim(),
        price: Number(newTierPrice || 0),
        capacity: newTierCap.trim() ? Number(newTierCap) : null,
        team_size: Math.max(1, Number(newTierTeam || 1)),
      });
      setTickets((prev) => [...prev, created]);
      setNewTierName("");
      setNewTierPrice("0");
      setNewTierCap("");
      setNewTierTeam("1");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add ticket tier.");
    }
  };

  const handleRemoveTier = async (ticketId: string) => {
    try {
      await ticketsApi.remove(event.id, ticketId);
      setTickets((prev) => prev.filter((t) => t.id !== ticketId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to remove ticket tier.");
    }
  };

  const handleAddUpi = async () => {
    if (!newUpiLabel.trim() || !newUpiId.trim()) return;
    setError(null);
    try {
      const created = await upiPoolApi.create(event.id, {
        label: newUpiLabel.trim(),
        upi_id: newUpiId.trim(),
        daily_limit: Math.max(1, Number(newUpiLimit || 18)),
      });
      setUpiAccounts((prev) => [...prev, created]);
      setNewUpiLabel("");
      setNewUpiId("");
      setNewUpiLimit("18");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add UPI account.");
    }
  };

  const handleRemoveUpi = async (upiId: string) => {
    try {
      await upiPoolApi.remove(event.id, upiId);
      setUpiAccounts((prev) => prev.filter((u) => u.id !== upiId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to remove UPI account.");
    }
  };

  const durationLabel = useMemo(() => {
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return "";
    }
    const mins = Math.round((end.getTime() - start.getTime()) / 60000);
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return hrs > 0 ? `${hrs}h ${rem > 0 ? `${rem}m` : ""}`.trim() : `${rem}m`;
  }, [startAt, endAt]);

  const handleMediaUpload = async (
    file: File | undefined,
    kind: "banner" | "logo"
  ) => {
    if (!file) return;
    setError(null);
    const prepared = await prepareImageForUpload(file, {
      kind: "general",
      maxDimension: kind === "banner" ? 1600 : 512,
      alwaysCompress: false,
    });
    if ("error" in prepared) {
      setError(prepared.error);
      return;
    }
    setUploadingMedia(kind);
    try {
      const res = await eventsApi.uploadMedia(event.id, kind, prepared.file);
      if (kind === "banner") {
        setBannerUrl(res.url);
        setBannerPreview(res.url);
      } else {
        setLogoUrl(res.url);
        setLogoPreview(res.url);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to upload ${kind}.`);
    } finally {
      setUploadingMedia(null);
    }
  };

  const buildPayload = () => {
    const finalVenue =
      eventMode === "in_person"
        ? venuePreset === "Other / Custom"
          ? customVenue.trim()
          : venuePreset
        : "";

    const socialLinks: Record<string, string> = {};
    if (whatsapp.trim()) socialLinks.whatsapp = whatsapp.trim();
    if (instagram.trim()) socialLinks.instagram = instagram.trim();
    if (phone.trim()) socialLinks.phone = phone.trim();
    if (website.trim()) socialLinks.website = website.trim();

    return {
      title: title.trim(),
      slug: slug.trim() || undefined,
      description_rich_html: descriptionHtml,
      banner_url: bannerUrl.trim() || null,
      logo_url: logoUrl.trim() || null,
      event_mode: eventMode,
      venue: finalVenue,
      venue_details: venueDetails.trim(),
      meeting_url: eventMode === "online" ? meetingUrl.trim() || null : null,
      start_at: fromLocalInput(startAt) || undefined,
      end_at: fromLocalInput(endAt) || undefined,
      timezone: tz,
      reg_open_at: fromLocalInput(regOpenAt),
      reg_close_at: fromLocalInput(regCloseAt),
      is_registration_closed: isRegClosed,
      social_links_json: socialLinks,
      media_links_json: mediaLinks.filter((m) => m.url.trim().length > 0),
      max_seats: maxSeats.trim() ? Math.max(1, Number(maxSeats)) : null,
      enable_waitlist: enableWaitlist,
      attendance_mode: attendanceMode,
      is_paid: isPaid,
      registration_fee: isPaid ? Number(registrationFee || 0) : 0,
    };
  };

  const isDraftOrRejected = event.status === "draft" || event.status === "rejected";
  const canPublishDirect = Boolean(event.can_publish_direct);

  const handleSave = async (action: "draft" | "publish") => {
    clearSavedTimer();
    setShowSaved(false);
    setSaving(action);
    setError(null);
    const submittedFields: EventSnapshotInput = {
      title,
      slug,
      descriptionHtml,
      bannerUrl,
      logoUrl,
      eventMode,
      venue: resolvedVenue,
      venueDetails,
      meetingUrl,
      startAt,
      endAt,
      tz,
      regOpenAt,
      regCloseAt,
      isRegClosed,
      whatsapp,
      instagram,
      phone,
      website,
      mediaLinks: mediaLinks.filter((m) => m.url.trim().length > 0),
      maxSeats,
      enableWaitlist,
      attendanceMode,
      isPaid,
      registrationFee,
    };
    try {
      let updated = await eventsApi.update(event.id, buildPayload());
      const confirmedMediaLinks = updated.media_links_json || submittedFields.mediaLinks;
      setSlug(updated.slug);
      setMediaLinks(confirmedMediaLinks);
      setSavedSnapshot(
        serializeEventSnapshot({
          ...submittedFields,
          slug: updated.slug,
          mediaLinks: confirmedMediaLinks,
        })
      );
      if (action === "publish" && isDraftOrRejected) {
        const nextAction = canPublishDirect ? "publish" : "submit";
        updated = await eventsApi.transitionStatus(updated.id, nextAction);
      }
      scheduleSavedConfirmation();
      onUpdated(updated);
      emitDataSync("events", {
        source: "EventEditor",
        action: "update",
        eventId: event.id,
      });
      if (updated.slug !== event.slug) {
        router.replace(`/manage/${updated.slug}?tab=edit`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save changes.");
    } finally {
      setSaving(null);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Permanently delete "${event.title}"? This cannot be undone.`)) {
      return;
    }
    setError(null);
    try {
      await eventsApi.delete(event.id);
      router.push("/manage");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete event.");
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:pb-6">
      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm break-words overflow-hidden"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Media, Slug, Schedule, Venue */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <fieldset disabled={readOnly} className="contents">
          {/* Banner & Logo */}
          <section className="glass-panel rounded-md p-4 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-on-surface">Event Banner (16:9)</span>
                {!readOnly && (
                  <>
                    <input
                      ref={bannerInputRef}
                      type="file"
                      accept={IMAGE_UPLOAD_ACCEPT}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        handleMediaUpload(file, "banner");
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingMedia !== null}
                      onClick={() => bannerInputRef.current?.click()}
                      className="font-label text-label-sm text-primary hover:underline disabled:opacity-60"
                    >
                      {uploadingMedia === "banner" ? "Uploading..." : "Upload image"}
                    </button>
                  </>
                )}
              </div>
              <div className="relative w-full aspect-video rounded overflow-hidden border border-border-subtle bg-surface-subtle flex items-center justify-center">
                {bannerPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={bannerPreview}
                    alt="Banner preview"
                    className="w-full h-full object-cover object-center"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-on-surface-muted">
                    <ImagePlus className="w-6 h-6" aria-hidden="true" />
                    <span className="font-body text-label-sm">
                      {ALLOWED_IMAGE_FORMAT_LABEL} · max {GENERAL_IMAGE_MAX_LABEL}
                    </span>
                  </div>
                )}
              </div>
              <input
                type="url"
                value={bannerUrl}
                onChange={(e) => {
                  setBannerUrl(e.target.value);
                  setBannerPreview(e.target.value);
                }}
                placeholder="https://... banner URL (Supabase public bucket)"
                className="h-9 px-3 rounded glass-input font-body text-body-sm"
              />
            </div>

            <div className="flex items-center gap-3 pt-2 border-t border-border-footer">
              <button
                type="button"
                disabled={readOnly || uploadingMedia !== null}
                onClick={() => logoInputRef.current?.click()}
                className="w-12 h-12 rounded border border-dashed border-border-strong bg-surface-subtle/60 flex items-center justify-center shrink-0 overflow-hidden disabled:opacity-60"
                aria-label="Upload logo image"
              >
                {logoPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoPreview} alt="Logo preview" className="w-full h-full object-cover" />
                ) : (
                  <ImagePlus className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
                )}
              </button>
              <input
                ref={logoInputRef}
                type="file"
                accept={IMAGE_UPLOAD_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  handleMediaUpload(file, "logo");
                }}
              />
              <div className="flex-1 flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface">
                  Event / Club Logo{" "}
                  <span className="text-on-surface-muted font-normal">
                    ({ALLOWED_IMAGE_FORMAT_LABEL} · max {GENERAL_IMAGE_MAX_LABEL})
                  </span>
                </span>
                <input
                  type="url"
                  value={logoUrl}
                  onChange={(e) => {
                    setLogoUrl(e.target.value);
                    setLogoPreview(e.target.value);
                  }}
                  placeholder="https://... logo URL"
                  className="h-8 px-2.5 rounded glass-input font-body text-body-sm"
                />
              </div>
            </div>
          </section>

          {/* Custom Slug & Schedule */}
          <section className="glass-panel rounded-md p-4 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="event-slug" className="font-label text-label-md text-on-surface">
                  Custom URL Slug
                </label>
                <Link
                  href={`/event/${slug || event.slug}`}
                  className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
                >
                  <span>View public page</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
              <div className="flex items-center rounded border border-border-subtle overflow-hidden bg-surface/60">
                <span className="px-2.5 font-mono text-mono-sm text-on-surface-muted border-r border-border-subtle">
                  /event/
                </span>
                <input
                  id="event-slug"
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full h-9 px-2.5 bg-transparent font-mono text-mono-sm text-on-surface focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">Starts</label>
                <input
                  type="datetime-local"
                  value={startAt}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    setStartAt(newStart);
                    if (!newStart) return;
                    const newStartDate = newStart.split("T")[0];
                    const endTime = endAt.split("T")[1] || "17:30";
                    const syncedEnd = `${newStartDate}T${endTime}`;
                    setEndAt(syncedEnd <= newStart ? newStart : syncedEnd);
                  }}
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm tabular-nums"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">Ends</label>
                <input
                  type="datetime-local"
                  min={startAt}
                  value={endAt}
                  onChange={(e) => setEndAt(e.target.value)}
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="font-label text-label-sm text-on-surface-secondary">Timezone</label>
                {durationLabel && (
                  <span className="font-label text-label-sm text-primary tabular-nums">
                    Duration: {durationLabel}
                  </span>
                )}
              </div>
              <select
                value={tz}
                onChange={(e) => setTz(e.target.value)}
                className="h-9 px-2.5 rounded glass-input font-body text-body-sm"
              >
                {TIMEZONE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border-footer">
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Reg Opens (optional)
                </label>
                <input
                  type="datetime-local"
                  value={regOpenAt}
                  onChange={(e) => setRegOpenAt(e.target.value)}
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm tabular-nums"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Reg Closes (optional)
                </label>
                <input
                  type="datetime-local"
                  value={regCloseAt}
                  onChange={(e) => setRegCloseAt(e.target.value)}
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm tabular-nums"
                />
              </div>
            </div>
          </section>

          {/* Campus Venue & Mode */}
          <section className="glass-panel rounded-md p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-on-surface">Event Mode</span>
              <SlidingTabs
                role="radiogroup"
                ariaLabel="Event mode"
                value={eventMode}
                disabled={readOnly}
                onChange={setEventMode}
                buttonClassName="px-2.5 py-1 min-h-[28px] font-label text-label-sm"
                activeTextClassName="text-primary font-semibold"
                options={[
                  { value: "in_person", label: "In person" },
                  { value: "online", label: "Online" },
                ]}
              />
            </div>

            {eventMode === "in_person" ? (
              <>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface-secondary">
                    Campus Venue
                  </label>
                  <select
                    value={venuePreset}
                    onChange={(e) => setVenuePreset(e.target.value)}
                    className="h-9 px-3 rounded glass-input font-body text-body-sm"
                  >
                    {CAMPUS_VENUES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                {venuePreset === "Other / Custom" && (
                  <input
                    type="text"
                    value={customVenue}
                    onChange={(e) => setCustomVenue(e.target.value)}
                    placeholder="Enter custom venue name"
                    className="h-9 px-3 rounded glass-input font-body text-body-sm"
                  />
                )}
                <input
                  type="text"
                  value={venueDetails}
                  onChange={(e) => setVenueDetails(e.target.value)}
                  placeholder="Room / floor note (optional)"
                  className="h-9 px-3 rounded glass-input font-body text-body-sm"
                />
              </>
            ) : (
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Meeting URL
                </label>
                <input
                  type="url"
                  value={meetingUrl}
                  onChange={(e) => setMeetingUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                  className="h-9 px-3 rounded glass-input font-body text-body-sm"
                />
              </div>
            )}
          </section>
          </fieldset>
        </div>

        {/* Right Column: Title, Tiptap, Socials, Media Links, Controls, Lifecycle */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          <fieldset disabled={readOnly} className="contents">
          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="event-title" className="font-label text-label-md text-on-surface">
                Event Title
              </label>
              <input
                id="event-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="h-10 px-3 rounded glass-input font-headline text-headline-sm text-on-surface"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-on-surface">About</span>
              <RichTextEditor
                value={descriptionHtml}
                onChange={setDescriptionHtml}
                readOnly={readOnly}
              />
            </div>

            {/* Social & Contact Links */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border-footer">
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  WhatsApp Group URL
                </label>
                <input
                  type="text"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="https://chat.whatsapp.com/..."
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Coordinator Phone
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98470 00000"
                  className="h-9 px-2.5 rounded glass-input font-mono text-mono-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Instagram URL
                </label>
                <input
                  type="text"
                  value={instagram}
                  onChange={(e) => setInstagram(e.target.value)}
                  placeholder="https://instagram.com/..."
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Website URL
                </label>
                <input
                  type="text"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://..."
                  className="h-9 px-2.5 rounded glass-input font-body text-body-sm"
                />
              </div>
            </div>
          </section>

          {/* External Gallery Links */}
          <section className="glass-panel rounded-md p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-headline text-headline-sm text-on-surface">
                  External Media &amp; Gallery Links
                </h2>
                <p className="font-body text-body-sm text-on-surface-muted">
                  Google Drive, Photos, or YouTube links shown on the public page.
                </p>
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() =>
                    setMediaLinks((prev) => [
                      ...prev,
                      { label: "View Event Photos", url: "", type: "photos" },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Link</span>
                </button>
              )}
            </div>
            {mediaLinks.length > 0 && (
              <div className="flex flex-col gap-2">
                {mediaLinks.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={item.label}
                      onChange={(e) =>
                        setMediaLinks((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row))
                        )
                      }
                      placeholder="Label"
                      className="col-span-4 h-9 px-2.5 rounded glass-input font-body text-body-sm"
                    />
                    <input
                      type="url"
                      value={item.url}
                      onChange={(e) =>
                        setMediaLinks((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, url: e.target.value } : row))
                        )
                      }
                      placeholder="https://drive.google.com/..."
                      className="col-span-7 h-9 px-2.5 rounded glass-input font-body text-body-sm"
                    />
                    {!readOnly && (
                      <button
                        type="button"
                        aria-label="Remove media link"
                        onClick={() => setMediaLinks((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 h-9 flex items-center justify-center rounded glass-input text-status-danger"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Registration & Attendance Controls */}
          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Registration &amp; Attendance Controls
            </h2>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-col gap-1 w-28">
                <label className="font-label text-label-sm text-on-surface-secondary">
                  Capacity
                </label>
                <input
                  type="number"
                  min={1}
                  value={maxSeats}
                  onChange={(e) => setMaxSeats(e.target.value)}
                  placeholder="Unlimited"
                  className="h-9 px-2.5 rounded glass-input font-mono text-mono-sm"
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 pb-1.5">
                <ToggleRow
                  label="Waitlisting"
                  checked={enableWaitlist}
                  disabled={readOnly}
                  onChange={setEnableWaitlist}
                />
                <ToggleRow
                  label="Dual-session"
                  checked={attendanceMode === "dual"}
                  disabled={readOnly}
                  onChange={(checked) => setAttendanceMode(checked ? "dual" : "single")}
                />
                <ToggleRow
                  label="Close reg"
                  checked={isRegClosed}
                  disabled={readOnly}
                  onChange={setIsRegClosed}
                />
                <ToggleRow
                  label="Paid Event"
                  checked={isPaid}
                  disabled={readOnly}
                  onChange={setIsPaid}
                />
              </div>
            </div>

            {isPaid && (
              <div className="pt-4 border-t border-border-footer flex flex-col gap-5">
                {/* Flat Fee */}
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex flex-col gap-1 w-40">
                    <label className="font-label text-label-sm text-on-surface-secondary">
                      Flat Fee (INR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={registrationFee}
                      onChange={(e) => setRegistrationFee(e.target.value)}
                      className="h-9 px-2.5 rounded glass-input font-mono text-mono-sm tabular-nums"
                    />
                  </div>
                  <p className="font-body text-label-sm text-on-surface-muted flex-1">
                    Used when no competition ticket tiers are added below.
                  </p>
                </div>

                {/* Competition Ticket Tiers (event_tickets) */}
                <div className="flex flex-col gap-2.5">
                  <h3 className="font-headline text-label-lg text-on-surface">
                    Multiple Competitions / Ticket Tiers
                  </h3>
                  {tickets.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {tickets.map((t) => (
                        <div
                          key={t.id}
                          className="px-3 py-2 rounded bg-surface/60 border border-border-footer flex flex-wrap items-center justify-between gap-2 text-body-sm"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-on-surface">{t.name}</span>{" "}
                            <span className="font-mono text-mono-sm text-primary ml-1">
                              {Number(t.price) === 0 ? "Free" : `₹${Number(t.price)}`}
                            </span>
                            <span className="text-label-sm text-on-surface-muted ml-2">
                              {t.capacity ? `${t.capacity} seats` : "Unlimited"} ·{" "}
                              {t.team_size > 1 ? `Team (${t.team_size})` : "Solo"}
                            </span>
                          </div>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTier(t.id)}
                              aria-label={`Remove ${t.name}`}
                              className="p-1 rounded text-status-danger hover:bg-status-danger-bg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {!readOnly && (
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={newTierName}
                      onChange={(e) => setNewTierName(e.target.value)}
                      placeholder="Competition name"
                      className="col-span-5 h-9 px-2.5 rounded glass-input font-body text-body-sm"
                    />
                    <input
                      type="number"
                      min={0}
                      value={newTierPrice}
                      onChange={(e) => setNewTierPrice(e.target.value)}
                      placeholder="INR"
                      className="col-span-2 h-9 px-2 rounded glass-input font-mono text-mono-sm tabular-nums"
                    />
                    <input
                      type="number"
                      min={1}
                      value={newTierCap}
                      onChange={(e) => setNewTierCap(e.target.value)}
                      placeholder="Seats"
                      className="col-span-2 h-9 px-2 rounded glass-input font-mono text-mono-sm tabular-nums"
                    />
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={newTierTeam}
                      onChange={(e) => setNewTierTeam(e.target.value)}
                      placeholder="Team"
                      className="col-span-2 h-9 px-2 rounded glass-input font-mono text-mono-sm tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleAddTier}
                      aria-label="Add ticket tier"
                      className="col-span-1 h-9 rounded bg-primary-container text-primary flex items-center justify-center hover:bg-primary hover:text-on-primary transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  )}
                </div>

                {/* Shared Multi-UPI Round-Robin Pool */}
                <div className="flex flex-col gap-2.5 pt-3 border-t border-border-footer">
                  <div>
                    <h3 className="font-headline text-label-lg text-on-surface">
                      Multi-UPI Round-Robin Pool
                    </h3>
                    <p className="font-body text-label-sm text-on-surface-muted">
                      Rotates incoming payments across organizer UPI IDs (default 18/day cap).
                    </p>
                  </div>
                  {upiAccounts.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {upiAccounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="px-3 py-2 rounded bg-surface/60 border border-border-footer flex flex-wrap items-center justify-between gap-2 text-body-sm"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-on-surface">{acc.label}</span>
                            <span className="font-mono text-mono-sm text-primary ml-2">
                              {acc.upi_id}
                            </span>
                            <span className="font-mono text-[11px] text-on-surface-muted ml-2">
                              {acc.today_count}/{acc.daily_limit} today
                            </span>
                          </div>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => handleRemoveUpi(acc.id)}
                              aria-label={`Remove ${acc.upi_id}`}
                              className="p-1 rounded text-status-danger hover:bg-status-danger-bg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {!readOnly && (
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={newUpiLabel}
                      onChange={(e) => setNewUpiLabel(e.target.value)}
                      placeholder="Label / Owner"
                      className="col-span-4 h-9 px-2.5 rounded glass-input font-body text-body-sm"
                    />
                    <input
                      type="text"
                      value={newUpiId}
                      onChange={(e) => setNewUpiId(e.target.value)}
                      placeholder="name@okaxis"
                      className="col-span-5 h-9 px-2.5 rounded glass-input font-mono text-mono-sm"
                    />
                    <input
                      type="number"
                      min={1}
                      value={newUpiLimit}
                      onChange={(e) => setNewUpiLimit(e.target.value)}
                      placeholder="Cap"
                      className="col-span-2 h-9 px-2 rounded glass-input font-mono text-mono-sm tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleAddUpi}
                      aria-label="Add UPI account"
                      className="col-span-1 h-9 rounded bg-primary-container text-primary flex items-center justify-center hover:bg-primary hover:text-on-primary transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  )}
                </div>
              </div>
            )}
          </section>

          </fieldset>

          {/* Event Status & Lifecycle */}
          <section className="glass-panel rounded-md p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex flex-col gap-1 min-w-0">
              <h2 className="font-headline text-headline-sm text-on-surface">
                Event Status
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted">
                {event.status === "published"
                  ? "Live on the public events feed. Status changes apply immediately without affecting unsaved edits."
                  : event.status === "completed"
                    ? "Marked as finished. Authorized editors can reopen or move it back to Draft."
                    : event.status === "pending_approval"
                      ? "Awaiting approval before going live on the public events feed."
                      : event.status === "rejected"
                        ? "Returned for revisions. Update details and resubmit when ready."
                        : "Hidden from the public events feed until published."}
              </p>
            </div>
            {!readOnly && event.can_edit && event.status === "published" && onRequestComplete && (
              <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  disabled={pendingStatusAction !== null}
                  onClick={onRequestComplete}
                  className="btn-glass-secondary flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3.5 py-2 rounded-xl sm:rounded font-label text-[13px] sm:text-label-sm font-semibold whitespace-nowrap disabled:opacity-60"
                >
                  {pendingStatusAction === "complete" ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {pendingStatusAction === "complete" ? "Updating..." : "Mark Completed"}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* Delete Event / Danger Zone */}
          {!readOnly && event.can_delete && (
            <section className="glass-panel rounded-md p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex flex-col gap-1 min-w-0">
                <h2 className="font-headline text-headline-sm text-on-surface">
                  Delete Event
                </h2>
                <p className="font-body text-body-sm text-on-surface-muted">
                  Permanently remove this event and archive registrations.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDelete}
                className="w-full sm:w-auto min-h-[40px] sm:min-h-[36px] px-3.5 py-2 rounded-xl sm:rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-label text-[13px] sm:text-label-sm font-semibold hover:opacity-90 shrink-0 whitespace-nowrap"
              >
                Delete Event
              </button>
            </section>
          )}
        </div>
      </div>

      {/* Sticky Bottom Action Bar */}
      {!readOnly && (isDirty || isSaving || showSaved) && (
      <div className="sticky bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.25rem)] md:bottom-0 z-20 rounded-md border border-border-subtle bg-white/95 backdrop-blur-md shadow-lg px-4 sm:px-5 py-3 flex flex-nowrap items-center justify-between gap-3">
        <span
          aria-live="polite"
          title={saveStatusText || undefined}
          className={`font-body text-body-sm min-w-0 flex-1 truncate ${
            isSaving
              ? "text-primary font-medium"
              : isDirty
                ? "text-status-warning font-medium"
                : showSaved
                  ? "text-on-surface-secondary"
                  : ""
          }`}
        >
          {saveStatusText || "\u00A0"}
        </span>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {isDraftOrRejected && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSave("draft")}
              className="min-h-[40px] px-3 sm:px-4 py-2 rounded glass-input text-on-surface-secondary hover:text-on-surface font-label text-label-sm sm:text-label-md whitespace-nowrap disabled:opacity-60"
            >
              {saving === "draft" ? "Saving..." : "Save Draft"}
            </button>
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSave("publish")}
            className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm sm:text-label-md whitespace-nowrap disabled:opacity-60"
          >
            {saving === "publish"
              ? isDraftOrRejected && !canPublishDirect
                ? "Submitting..."
                : isDraftOrRejected
                  ? "Publishing..."
                  : "Saving..."
              : isDraftOrRejected
                ? canPublishDirect
                  ? "Publish Event"
                  : "Submit for Approval"
                : "Save Changes"}
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
