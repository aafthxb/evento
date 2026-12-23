import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  ExternalLink,
  Globe,
  ImageIcon,
  MapPin,
  Settings2,
  Users,
  Video,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { EventRegistrationPanel } from "@/components/EventRegistrationPanel";
import { MobileHeader } from "@/components/MobileHeader";
import { PastParticipantsLookup } from "@/components/PastParticipantsLookup";
import { BRAND } from "@/config/brand";
import { serverApiFetch, type EventDetail } from "@/lib/api";

export const dynamic = "force-dynamic";

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function formatDateTime(iso: string, tz = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const event = await serverApiFetch<EventDetail>(
    `/events/by-slug/${encodeURIComponent(slug)}`
  );
  if (!event) {
    return { title: `Event Not Found` };
  }
  const description =
    stripHtml(event.description_rich_html || "").slice(0, 160) ||
    `${event.community_name} event on ${formatDateTime(event.start_at, event.timezone)}.`;

  return {
    title: event.title,
    description,
    openGraph: {
      title: `${event.title} — ${BRAND.name}`,
      description,
      type: "article",
      images: event.banner_url ? [{ url: event.banner_url, alt: event.title }] : undefined,
    },
  };
}

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const event = await serverApiFetch<EventDetail>(
    `/events/by-slug/${encodeURIComponent(slug)}`
  );
  if (!event) {
    notFound();
  }

  const socialEntries = Object.entries(event.social_links_json || {}).filter(
    ([, value]) => typeof value === "string" && value.trim().length > 0
  );
  const mediaLinks = (event.media_links_json || []).filter(
    (item) => item && typeof item.url === "string" && item.url.trim().length > 0
  );
  const isClosed =
    event.is_registration_closed ||
    (event.reg_close_at ? new Date(event.reg_close_at) < new Date() : false);

  return (
    <AppShell hideMobileTopBar>
      <div className="flex flex-col gap-4 md:gap-6">
        <MobileHeader
          backHref="/"
          backLabel="Back to Campus Events"
          title={event.title}
          rightAction={
            <Link
              href={`/manage/${event.slug}`}
              aria-label="Manage event"
              className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
            >
              <Settings2 className="w-[18px] h-[18px]" aria-hidden="true" />
            </Link>
          }
        />

        {/* Desktop top bar */}
        <div className="hidden md:flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 font-label text-label-md text-on-surface-secondary hover:text-primary transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Campus Events</span>
          </Link>
          <Link
            href={`/manage/${event.slug}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Manage Event</span>
          </Link>
        </div>

        {/* Banner Hero */}
        <article className="glass-panel rounded-md overflow-hidden">
          <div className="relative w-full aspect-video bg-surface-subtle overflow-hidden">
            {event.banner_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={event.banner_url}
                alt={event.title}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-primary-container via-surface-subtle to-primary/20 flex flex-col items-center justify-center p-6 text-center">
                <span className="font-headline font-bold text-4xl text-primary tracking-tight">
                  {BRAND.monogram}
                </span>
                <span className="font-label text-label-md text-on-surface-secondary mt-2">
                  {event.community_name}
                </span>
              </div>
            )}
          </div>

          <div className="p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Main Info */}
            <div className="lg:col-span-8 flex flex-col gap-6">
              <header className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full glass-subtle text-primary font-label text-label-sm">
                    {event.community_name}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-surface-subtle text-on-surface-secondary font-label text-label-sm capitalize">
                    {event.timeline_bucket}
                  </span>
                  {event.attendance_mode === "dual" && (
                    <span className="px-2.5 py-0.5 rounded-sm bg-status-warning-bg text-status-warning font-label text-label-sm">
                      Dual-Session Attendance
                    </span>
                  )}
                </div>
                <h1 className="font-headline text-headline-lg text-on-surface">{event.title}</h1>
              </header>

              {/* About Rich Text */}
              <section className="flex flex-col gap-2">
                <h2 className="font-headline text-headline-sm text-on-surface">About</h2>
                {event.description_rich_html ? (
                  <div
                    className="rich-content font-body text-body-md text-on-surface-secondary leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: event.description_rich_html }}
                  />
                ) : (
                  <p className="font-body text-body-md text-on-surface-muted">
                    Event details will be updated by the organizer soon.
                  </p>
                )}
              </section>

              {/* External Gallery Links */}
              {mediaLinks.length > 0 && (
                <section className="flex flex-col gap-3 pt-4 border-t border-border-footer">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    Event Photos &amp; Videos
                  </h2>
                  <div className="flex flex-wrap gap-3">
                    {mediaLinks.map((item, idx) => {
                      const isVideo =
                        item.type === "video" || /youtube|youtu\.be|reel/i.test(item.url);
                      return (
                        <a
                          key={`${item.url}-${idx}`}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded glass-input text-primary hover:border-primary font-label text-label-md transition-colors"
                        >
                          {isVideo ? (
                            <Video className="w-4 h-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                          )}
                          <span>{item.label || (isVideo ? "Watch Videos" : "View Event Photos")}</span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
                        </a>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Social & Contact Links */}
              {socialEntries.length > 0 && (
                <section className="flex flex-col gap-2.5 pt-4 border-t border-border-footer">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    Contact &amp; Socials
                  </h2>
                  <div className="flex flex-wrap gap-2.5">
                    {socialEntries.map(([key, value]) => {
                      const isUrl = /^https?:\/\//i.test(value);
                      return isUrl ? (
                        <a
                          key={key}
                          href={value}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary capitalize"
                        >
                          <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{key.replace("_", " ")}</span>
                        </a>
                      ) : (
                        <span
                          key={key}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-subtle font-mono text-mono-sm text-on-surface-secondary"
                        >
                          <span className="font-label capitalize text-on-surface-muted">
                            {key.replace("_", " ")}:
                          </span>
                          <span>{value}</span>
                        </span>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>

            {/* Side Meta & CTA Card */}
            <aside className="lg:col-span-4 flex flex-col gap-4">
              <div className="rounded-md bg-surface/70 border border-border-subtle p-5 flex flex-col gap-4">
                <div className="flex items-start gap-3">
                  <Calendar className="w-4 h-4 text-primary shrink-0 mt-1" aria-hidden="true" />
                  <div className="text-body-sm">
                    <div className="font-label text-on-surface">
                      {formatDateTime(event.start_at, event.timezone)}
                    </div>
                    <div className="text-on-surface-muted">
                      Ends {formatDateTime(event.end_at, event.timezone)}
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-primary shrink-0 mt-1" aria-hidden="true" />
                  <div className="text-body-sm">
                    <div className="font-label text-on-surface">
                      {event.event_mode === "online"
                        ? "Online Event"
                        : event.venue || "Campus Venue"}
                    </div>
                    {event.venue_details && (
                      <div className="text-on-surface-muted">{event.venue_details}</div>
                    )}
                    {event.event_mode === "online" && event.meeting_url && (
                      <a
                        href={event.meeting_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline inline-flex items-center gap-1 mt-0.5"
                      >
                        <span>Join link</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Users className="w-4 h-4 text-primary shrink-0 mt-1" aria-hidden="true" />
                  <div className="text-body-sm text-on-surface-secondary tabular-nums">
                    {event.max_seats
                      ? `${event.registered_count} / ${event.max_seats} seats confirmed`
                      : `${event.registered_count} registered`}
                  </div>
                </div>

                <EventRegistrationPanel event={event} isClosed={isClosed} />
              </div>
            </aside>
          </div>
        </article>

        {/* Teacher / Faculty Read-Only Past Attendance Lookup */}
        <PastParticipantsLookup
          eventId={event.id}
          isPast={event.timeline_bucket === "past"}
        />
      </div>
    </AppShell>
  );
}
