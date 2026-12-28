"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Award,
  Download,
  FileText,
  ImagePlus,
  Save,
  Send,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { formatOptionalRollNumber } from "@/lib/accountSignup";
import {
  ApiError,
  certificatesApi,
  eventReportsApi,
  odLettersApi,
  type CertificateStatusResponse,
  type EventDetail,
  type EventReportAnswers,
  type EventReportResponse,
  type OdLettersPreviewResponse,
} from "@/lib/api";
import { prepareImageForUpload } from "@/lib/imageCompression";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  GENERAL_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";

type SubTab = "od" | "report" | "certificates";

interface ODAndReportsPanelProps {
  event: EventDetail;
  readOnly?: boolean;
  canGenerateOd?: boolean;
  canCreateReport?: boolean;
  canManageCertificates?: boolean;
}

export function ODAndReportsPanel({
  event,
  readOnly = false,
  canGenerateOd,
  canCreateReport,
  canManageCertificates,
}: ODAndReportsPanelProps) {
  const allowGenerateOd = canGenerateOd ?? (!readOnly && Boolean(event.can_generate_od));
  const allowCreateReport = canCreateReport ?? (!readOnly && Boolean(event.can_create_report));
  const allowManageCertificates =
    canManageCertificates ?? (!readOnly && Boolean(event.can_manage_certificates));
  const toast = useToast();
  const [subTab, setSubTab] = useState<SubTab>("od");

  // OD Letters State
  const [odData, setOdData] = useState<OdLettersPreviewResponse | null>(null);
  const [odLoading, setOdLoading] = useState(false);
  const [odError, setOdError] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  // Report Wizard State
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [reportData, setReportData] = useState<EventReportResponse | null>(null);
  const [answers, setAnswers] = useState<EventReportAnswers>({
    objectives: "",
    resource_person: "",
    resource_person_designation: "",
    session_summary: "",
    outcomes: "",
    follow_up_notes: "",
  });
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Certificate Delivery State
  const [certStatus, setCertStatus] = useState<CertificateStatusResponse | null>(null);
  const [certLoading, setCertLoading] = useState(false);
  const [certError, setCertError] = useState<string | null>(null);
  const [batchSize, setBatchSize] = useState<10 | 15 | 20>(15);
  const [sendingBatch, setSendingBatch] = useState(false);

  const loadOd = useCallback(async () => {
    setOdLoading(true);
    setOdError(null);
    try {
      const res = await odLettersApi.preview(event.id);
      setOdData(res);
    } catch (err) {
      setOdError(err instanceof ApiError ? err.message : "Could not load OD letter preview.");
    } finally {
      setOdLoading(false);
    }
  }, [event.id]);

  const loadReport = useCallback(async () => {
    setReportError(null);
    try {
      const res = await eventReportsApi.get(event.id);
      setReportData(res);
      setAnswers({
        objectives: res.answers_json?.objectives || "",
        resource_person: res.answers_json?.resource_person || "",
        resource_person_designation: res.answers_json?.resource_person_designation || "",
        session_summary: res.answers_json?.session_summary || "",
        outcomes: res.answers_json?.outcomes || "",
        follow_up_notes: res.answers_json?.follow_up_notes || "",
      });
      setPhotoUrls(res.photo_urls || []);
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : "Could not load event report.");
    }
  }, [event.id]);

  const loadCertStatus = useCallback(async () => {
    setCertLoading(true);
    setCertError(null);
    try {
      const res = await certificatesApi.eventStatus(event.id);
      setCertStatus(res);
    } catch (err) {
      setCertError(err instanceof ApiError ? err.message : "Could not load certificate status.");
    } finally {
      setCertLoading(false);
    }
  }, [event.id]);

  useEffect(() => {
    if (subTab === "od") loadOd();
    if (subTab === "report") loadReport();
    if (subTab === "certificates") loadCertStatus();
  }, [subTab, loadOd, loadReport, loadCertStatus]);

  const handleDownloadOd = async (dept?: string) => {
    const key = dept || "__all__";
    setDownloadingKey(key);
    setOdError(null);
    try {
      await odLettersApi.downloadPdf(event.id, event.slug, dept);
    } catch (err) {
      setOdError(err instanceof ApiError ? err.message : "Could not download OD PDF.");
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleSaveReport = async () => {
    setReportBusy(true);
    setReportError(null);
    try {
      const saved = await eventReportsApi.save(event.id, {
        answers_json: answers,
        photo_urls: photoUrls,
      });
      setReportData(saved);
      toast.success("Post-event report saved.");
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : "Could not save report.");
    } finally {
      setReportBusy(false);
    }
  };

  const handleUploadPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const slotsLeft = Math.max(0, 6 - photoUrls.length);
    if (slotsLeft === 0) {
      setReportError("Maximum 6 report photos allowed.");
      return;
    }
    setReportBusy(true);
    setReportError(null);
    try {
      const uploadedUrls: string[] = [];
      const errors: string[] = [];
      for (const rawFile of Array.from(files).slice(0, slotsLeft)) {
        const prepared = await prepareImageForUpload(rawFile, {
          kind: "general",
          maxDimension: 1280,
          alwaysCompress: true,
          preferredMimeTypes: ["image/jpeg"],
        });
        if ("error" in prepared) {
          errors.push(`${rawFile.name}: ${prepared.error}`);
          continue;
        }
        const res = await eventReportsApi.uploadPhoto(event.id, prepared.file);
        uploadedUrls.push(res.url);
      }
      if (uploadedUrls.length > 0) {
        const next = [...photoUrls, ...uploadedUrls].slice(0, 6);
        setPhotoUrls(next);
        toast.success(`${uploadedUrls.length} compressed photo(s) uploaded. Remember to save.`);
      }
      if (errors.length > 0) {
        setReportError(errors.join(" "));
      }
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : "Photo upload failed.");
    } finally {
      setReportBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };

  const handleExportReportPdf = async () => {
    setReportBusy(true);
    setReportError(null);
    try {
      if (event.can_create_report) {
        const saved = await eventReportsApi.save(event.id, {
          answers_json: answers,
          photo_urls: photoUrls,
        });
        setReportData(saved);
      }
      await eventReportsApi.downloadPdf(event.id, event.slug);
      toast.success("Post-event report PDF downloaded.");
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : "Failed to export report PDF.");
    } finally {
      setReportBusy(false);
    }
  };

  const handleSendCertBatch = async () => {
    setSendingBatch(true);
    setCertError(null);
    try {
      const res = await certificatesApi.sendBatch(event.id, { batch_size: batchSize });
      if (res.emails_disabled) {
        toast.info(
          res.detail ||
            "Certificate email delivery is disabled. Attendees can download PDFs in the Certificates page."
        );
      } else {
        toast.success(
          res.processed_count === 0
            ? "No pending eligible certificates left to send."
            : `Sent ${res.sent_count} of ${res.processed_count} certificate email(s). ${res.remaining_count} remaining.`
        );
      }
      if (res.failed_count > 0) {
        setCertError(`${res.failed_count} email(s) failed: ${res.errors[0]?.error || "Unknown error"}`);
      }
      await loadCertStatus();
    } catch (err) {
      setCertError(err instanceof ApiError ? err.message : "Batch delivery failed.");
    } finally {
      setSendingBatch(false);
    }
  };

  const breakdown = reportData?.attendance_breakdown;
  const sentPct =
    certStatus && certStatus.total_attended > 0
      ? Math.round((certStatus.total_sent / certStatus.total_attended) * 100)
      : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Sub-navigation keeping top hub at exact 7 tabs */}
      <SlidingTabs
        ariaLabel="OD, reports, and certificates sections"
        value={subTab}
        onChange={setSubTab}
        className="self-start flex-wrap"
        buttonClassName="px-3.5 py-2 font-label text-label-sm"
        activeTextClassName="text-primary font-semibold"
        options={[
          {
            value: "od",
            label: (
              <>
                <Users className="w-4 h-4" aria-hidden="true" />
                <span>OD Letters</span>
              </>
            ),
          },
          {
            value: "report",
            label: (
              <>
                <FileText className="w-4 h-4" aria-hidden="true" />
                <span>Post-Event Report</span>
              </>
            ),
          },
          {
            value: "certificates",
            label: (
              <>
                <Award className="w-4 h-4" aria-hidden="true" />
                <span>Certificate Delivery</span>
              </>
            ),
          },
        ]}
      />

      {/* SUB-TAB 1: Department-Wise OD Letters */}
      {subTab === "od" && (
        <div className="flex flex-col gap-4">
          <section className="glass-panel rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-headline text-headline-md text-on-surface">
                Department-Wise OD Letters
              </h2>
              <p className="font-body text-body-sm text-on-surface-secondary">
                Grouped automatically by Department, Program Level (UG/PG), and Year of Study for verified attendees only.
              </p>
            </div>
            {allowGenerateOd && (
            <button
              type="button"
              disabled={!odData || odData.total_attendees === 0 || downloadingKey === "__all__"}
              onClick={() => handleDownloadOd()}
              className="min-h-[42px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-50 font-label text-label-md inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>
                {downloadingKey === "__all__"
                  ? "Generating PDF..."
                  : `Download All (${odData?.departments.length ?? 0} Depts)`}
              </span>
            </button>
            )}
          </section>

          {odError && (
            <div className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm">
              {odError}
            </div>
          )}

          {odLoading ? (
            <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading OD letter groupings">
              {Array.from({ length: 2 }).map((_, idx) => (
                <section key={idx} className="glass-panel rounded-md overflow-hidden">
                  <div className="p-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3 bg-surface-subtle/30">
                    <div className="flex flex-col gap-1.5">
                      <Skeleton className="h-5 w-48" />
                      <Skeleton className="h-3.5 w-60 max-w-full" />
                    </div>
                    <Skeleton className="h-9 w-32 rounded" />
                  </div>
                  <div className="p-4 flex flex-col gap-2.5">
                    <Skeleton className="h-7 w-full rounded-sm" />
                    <Skeleton className="h-10 w-full rounded-sm" />
                    <Skeleton className="h-10 w-full rounded-sm" />
                  </div>
                </section>
              ))}
            </div>
          ) : !odData || odData.departments.length === 0 ? (
            <div className="glass-panel rounded-md p-8 text-center font-body text-body-md text-on-surface-muted">
              No verified <strong>attended</strong> students yet. OD letters populate once QR check-ins are completed
              {event.attendance_mode === "dual" ? " (both Morning and Afternoon scans)." : "."}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {odData.departments.map((dept) => (
                <section key={dept.department_name} className="glass-panel rounded-md overflow-hidden">
                  <div className="p-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3 bg-surface-subtle/30">
                    <div>
                      <h3 className="font-headline text-headline-sm text-on-surface">
                        Department of {dept.department_name}
                      </h3>
                      <p className="font-body text-label-sm text-on-surface-muted">
                        {dept.attendee_count} verified attendee{dept.attendee_count === 1 ? "" : "s"} ·{" "}
                        {dept.cohorts.map((c) => c.cohort_label).join(", ")}
                      </p>
                    </div>
                    {allowGenerateOd && (
                    <button
                      type="button"
                      disabled={downloadingKey === dept.department_name}
                      onClick={() => handleDownloadOd(dept.department_name)}
                      className="px-3.5 py-2 rounded glass-input font-label text-label-sm text-primary hover:border-primary inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {downloadingKey === dept.department_name ? "Generating..." : "Download PDF"}
                      </span>
                    </button>
                    )}
                  </div>

                  <div className="p-4 flex flex-col gap-3">
                    {dept.cohorts.map((cohort) => (
                      <div key={cohort.cohort_label} className="border border-border-subtle rounded overflow-hidden">
                        <div className="px-3 py-1.5 bg-primary-container/50 font-label text-label-sm text-primary">
                          {cohort.cohort_label} ({cohort.students.length})
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse font-body text-body-sm">
                            <tbody className="divide-y divide-border-footer">
                              {cohort.students.map((stu, i) => (
                                <tr key={stu.registration_id}>
                                  <td className="py-2 px-3 w-10 text-on-surface-muted tabular-nums">
                                    {i + 1}
                                  </td>
                                  <td className="py-2 px-3 font-medium text-on-surface">
                                    {stu.full_name}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-mono-sm text-on-surface-secondary">
                                    {formatOptionalRollNumber(stu.roll_number)}
                                  </td>
                                  <td className="py-2 px-3 text-on-surface-muted text-right">
                                    {stu.ticket_name || "General"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: Guided Post-Event Report Wizard */}
      {subTab === "report" && (
        <div className="flex flex-col gap-4">
          <section className="glass-panel rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-headline-md text-on-surface">
                Post-Event Report Wizard
              </h2>
              <p className="font-body text-body-sm text-on-surface-secondary">
                Merge Q&amp;A inputs, compressed photos, and live attendance breakdowns into a formal PDF archive.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { step: 1, label: "1. Resource Person" },
                { step: 2, label: "2. Summary & Outcomes" },
                { step: 3, label: "3. Photos" },
                { step: 4, label: "4. Preview & Export" },
              ].map((item) => (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => setWizardStep(item.step as 1 | 2 | 3 | 4)}
                  className={`px-3 py-1.5 rounded font-label text-label-sm transition-colors ${
                    wizardStep === item.step
                      ? "bg-primary text-on-primary"
                      : "glass-input text-on-surface-secondary hover:text-primary"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          {reportError && (
            <div
              role="alert"
              className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
            >
              <span className="min-w-0">{reportError}</span>
              <button
                type="button"
                aria-label="Dismiss report error"
                onClick={() => setReportError(null)}
                className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            {wizardStep === 1 && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-label-md text-on-surface">
                    Event Objectives
                  </label>
                  <textarea
                    rows={4}
                    disabled={!allowCreateReport}
                    value={answers.objectives || ""}
                    onChange={(e) => setAnswers((p) => ({ ...p, objectives: e.target.value }))}
                    placeholder="What were the core academic or community goals of this event?"
                    className="w-full p-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="font-label text-label-md text-on-surface">
                      Resource Person / Chief Guest
                    </label>
                    <input
                      type="text"
                      disabled={!allowCreateReport}
                      value={answers.resource_person || ""}
                      onChange={(e) => setAnswers((p) => ({ ...p, resource_person: e.target.value }))}
                      placeholder="e.g., Dr. Ananya Nair"
                      className="h-10 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="font-label text-label-md text-on-surface">
                      Designation &amp; Organization
                    </label>
                    <input
                      type="text"
                      disabled={!allowCreateReport}
                      value={answers.resource_person_designation || ""}
                      onChange={(e) =>
                        setAnswers((p) => ({ ...p, resource_person_designation: e.target.value }))
                      }
                      placeholder="e.g., Senior Engineer, KSUM"
                      className="h-10 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                    />
                  </div>
                </div>
              </>
            )}

            {wizardStep === 2 && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-label-md text-on-surface">
                    Session Summary
                  </label>
                  <textarea
                    rows={5}
                    disabled={!allowCreateReport}
                    value={answers.session_summary || ""}
                    onChange={(e) => setAnswers((p) => ({ ...p, session_summary: e.target.value }))}
                    placeholder="Summarize the agenda, keynote highlights, workshops, or competitions held."
                    className="w-full p-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-label-md text-on-surface">
                    Key Outcomes &amp; Impact
                  </label>
                  <textarea
                    rows={3}
                    disabled={!allowCreateReport}
                    value={answers.outcomes || ""}
                    onChange={(e) => setAnswers((p) => ({ ...p, outcomes: e.target.value }))}
                    placeholder="Skills gained, winners, student feedback, or deliverables."
                    className="w-full p-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-label-md text-on-surface">
                    Follow-up Notes
                  </label>
                  <textarea
                    rows={2}
                    disabled={!allowCreateReport}
                    value={answers.follow_up_notes || ""}
                    onChange={(e) => setAnswers((p) => ({ ...p, follow_up_notes: e.target.value }))}
                    placeholder="Action items for future editions or department archives."
                    className="w-full p-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-70"
                  />
                </div>
              </>
            )}

            {wizardStep === 3 && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-headline text-headline-sm text-on-surface">
                      Event Photographs ({photoUrls.length} / 6)
                    </h3>
                    <p className="font-body text-label-sm text-on-surface-muted">
                      Upload 2–6 photos ({ALLOWED_IMAGE_FORMAT_LABEL} · max {GENERAL_IMAGE_MAX_LABEL} each, auto-compressed).
                    </p>
                  </div>
                  {allowCreateReport && (
                    <>
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept={IMAGE_UPLOAD_ACCEPT}
                        multiple
                        className="hidden"
                        onChange={(e) => handleUploadPhotos(e.target.files)}
                      />
                      <button
                        type="button"
                        disabled={reportBusy || photoUrls.length >= 6}
                        onClick={() => photoInputRef.current?.click()}
                        className="px-3.5 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-50 font-label text-label-sm inline-flex items-center gap-1.5"
                      >
                        <ImagePlus className="w-4 h-4" aria-hidden="true" />
                        <span>{reportBusy ? "Uploading..." : "Upload Photos"}</span>
                      </button>
                    </>
                  )}
                </div>

                {photoUrls.length === 0 ? (
                  <div className="border border-dashed border-border-strong rounded-md p-8 text-center font-body text-body-sm text-on-surface-muted">
                    No photos attached yet. You can still export the PDF report without photos.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {photoUrls.map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="relative rounded-md overflow-hidden border border-border-subtle bg-surface"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Report photo ${idx + 1}`}
                          className="w-full h-40 object-cover"
                        />
                        {allowCreateReport && (
                          <button
                            type="button"
                            aria-label={`Remove photo ${idx + 1}`}
                            onClick={() => setPhotoUrls((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-2 right-2 w-8 h-8 rounded-full bg-surface/90 text-status-danger flex items-center justify-center shadow"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {wizardStep === 4 && (
              <div className="flex flex-col gap-4">
                <h3 className="font-headline text-headline-sm text-on-surface">
                  Live Attendance Breakdown
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <div className="rounded bg-surface/70 border border-border-subtle p-3 text-center">
                    <div className="font-label text-label-sm text-on-surface-muted">Confirmed</div>
                    <div className="font-headline text-headline-md text-on-surface tabular-nums">
                      {breakdown?.total_registered ?? 0}
                    </div>
                  </div>
                  <div className="rounded bg-surface/70 border border-border-subtle p-3 text-center">
                    <div className="font-label text-label-sm text-status-live">Attended</div>
                    <div className="font-headline text-headline-md text-status-live tabular-nums">
                      {breakdown?.attended_count ?? 0}
                    </div>
                  </div>
                  <div className="rounded bg-surface/70 border border-border-subtle p-3 text-center">
                    <div className="font-label text-label-sm text-status-warning">Partial</div>
                    <div className="font-headline text-headline-md text-status-warning tabular-nums">
                      {breakdown?.partial_count ?? 0}
                    </div>
                  </div>
                  <div className="rounded bg-surface/70 border border-border-subtle p-3 text-center">
                    <div className="font-label text-label-sm text-on-surface-muted">Absent</div>
                    <div className="font-headline text-headline-md text-on-surface tabular-nums">
                      {breakdown?.absent_count ?? 0}
                    </div>
                  </div>
                  <div className="rounded bg-surface/70 border border-border-subtle p-3 text-center">
                    <div className="font-label text-label-sm text-primary">Turnout</div>
                    <div className="font-headline text-headline-md text-primary tabular-nums">
                      {breakdown?.attendance_rate_pct ?? 0}%
                    </div>
                  </div>
                </div>

                {breakdown && breakdown.by_department.length > 0 && (
                  <div className="border border-border-subtle rounded overflow-hidden">
                    <table className="w-full text-left border-collapse font-body text-body-sm">
                      <thead>
                        <tr className="bg-surface-subtle/50 border-b border-border-subtle font-label text-label-sm text-on-surface-secondary">
                          <th className="py-2 px-3">Department</th>
                          <th className="py-2 px-3">Cohort</th>
                          <th className="py-2 px-3 text-right">Attended</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-footer">
                        {breakdown.by_department.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-3 text-on-surface">{row.department_name}</td>
                            <td className="py-2 px-3 text-on-surface-secondary">{row.cohort_label}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {row.count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <p className="font-body text-body-sm text-on-surface-secondary">
                  {photoUrls.length} photo(s) ready · Resource Person:{" "}
                  <span className="font-medium text-on-surface">
                    {answers.resource_person || "Not specified"}
                  </span>
                </p>
              </div>
            )}

            {/* Wizard Footer Actions */}
            <div className="pt-4 border-t border-border-footer flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={wizardStep === 1}
                  onClick={() => setWizardStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
                  className="px-3.5 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary disabled:opacity-40"
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  disabled={wizardStep === 4}
                  onClick={() => setWizardStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)}
                  className="px-3.5 py-2 rounded glass-input font-label text-label-sm text-primary disabled:opacity-40"
                >
                  Next →
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {allowCreateReport && (
                  <>
                    <button
                      type="button"
                      disabled={reportBusy}
                      onClick={handleSaveReport}
                      className="min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface inline-flex items-center gap-1.5"
                    >
                      <Save className="w-4 h-4" aria-hidden="true" />
                      <span>Save Draft</span>
                    </button>
                    <button
                      type="button"
                      disabled={reportBusy}
                      onClick={handleExportReportPdf}
                      className="min-h-[40px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-sm inline-flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      <span>{reportBusy ? "Exporting..." : "Export Report PDF"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* SUB-TAB 3: Chunked Certificate Email Delivery */}
      {subTab === "certificates" && (
        <div className="flex flex-col gap-4">
          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-headline text-headline-md text-on-surface">
                  Certificate Delivery
                </h2>
                <p className="font-body text-body-sm text-on-surface-secondary">
                  Verified <strong>attended</strong> registrants can download PDF certificates directly from the in-app <strong>Certificates</strong> page. Outbound certificate emails are currently paused.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={batchSize}
                  disabled={!allowManageCertificates}
                  onChange={(e) => setBatchSize(Number(e.target.value) as 10 | 15 | 20)}
                  aria-label="Certificate email batch size"
                  className="h-10 px-3 rounded glass-input font-label text-label-sm text-on-surface disabled:opacity-60"
                >
                  <option value={10}>10 per batch</option>
                  <option value={15}>15 per batch</option>
                  <option value={20}>20 per batch</option>
                </select>
                {allowManageCertificates && (
                <button
                  type="button"
                  disabled={
                    sendingBatch ||
                    !certStatus ||
                    certStatus.remaining_unsent === 0
                  }
                  onClick={handleSendCertBatch}
                  className="h-10 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-50 font-label text-label-sm inline-flex items-center gap-2"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {sendingBatch ? "Sending Batch..." : "Send Next Batch"}
                  </span>
                </button>
                )}
              </div>
            </div>

            {certError && (
              <div
                role="alert"
                className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
              >
                <span className="min-w-0">{certError}</span>
                <button
                  type="button"
                  aria-label="Dismiss certificate error"
                  onClick={() => setCertError(null)}
                  className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded bg-surface/70 border border-border-subtle p-3">
                <div className="font-label text-label-sm text-on-surface-muted">Eligible (Attended)</div>
                <div className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {certStatus?.total_attended ?? "—"}
                </div>
              </div>
              <div className="rounded bg-surface/70 border border-border-subtle p-3">
                <div className="font-label text-label-sm text-status-live">Emails Sent</div>
                <div className="font-headline text-headline-lg text-status-live tabular-nums">
                  {certStatus?.total_sent ?? "—"}
                </div>
              </div>
              <div className="rounded bg-surface/70 border border-border-subtle p-3">
                <div className="font-label text-label-sm text-primary">Remaining</div>
                <div className="font-headline text-headline-lg text-primary tabular-nums">
                  {certStatus?.remaining_unsent ?? "—"}
                </div>
              </div>
              <div className="rounded bg-surface/70 border border-border-subtle p-3">
                <div className="font-label text-label-sm text-status-warning">
                  Locked (Partial)
                </div>
                <div className="font-headline text-headline-lg text-status-warning tabular-nums">
                  {certStatus?.total_partial ?? "—"}
                </div>
              </div>
            </div>

            {certStatus && certStatus.total_attended > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between font-label text-label-sm text-on-surface-secondary">
                  <span>Delivery progress</span>
                  <span className="tabular-nums">{sentPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-surface-subtle overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{ width: `${sentPct}%` }}
                  />
                </div>
              </div>
            )}
          </section>

          {certLoading ? (
            <section className="glass-panel rounded-md overflow-hidden" aria-busy="true" aria-label="Loading certificate recipients">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-3">Cert ID</th>
                      <th className="py-2.5 px-3">Delivery</th>
                      <th className="py-2.5 px-4 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-footer">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-4">
                          <div className="flex flex-col gap-1.5">
                            <Skeleton className="h-4 w-36" />
                            <Skeleton className="h-3 w-48" />
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <Skeleton className="h-4 w-24" />
                        </td>
                        <td className="py-2.5 px-3">
                          <Skeleton className="h-5 w-20 rounded-sm" />
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <Skeleton className="h-7 w-16 rounded inline-block" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : certStatus && certStatus.recipients.length > 0 ? (
            <section className="glass-panel rounded-md overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-body text-body-sm">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-3">Cert ID</th>
                      <th className="py-2.5 px-3">Delivery</th>
                      <th className="py-2.5 px-4 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-footer">
                    {certStatus.recipients.map((rec) => (
                      <tr key={rec.registration_id}>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-on-surface">{rec.full_name}</div>
                          <div className="text-[11px] text-on-surface-muted">
                            {rec.email}
                            {rec.academic_label ? ` · ${rec.academic_label}` : ""}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-mono-sm text-on-surface-secondary">
                          {rec.cert_id}
                        </td>
                        <td className="py-2.5 px-3">
                          {rec.certificate_sent_at ? (
                            <span className="px-2 py-0.5 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm">
                              Sent {new Date(rec.certificate_sent_at).toLocaleDateString("en-IN")}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-sm bg-surface-subtle text-on-surface-secondary font-label text-label-sm">
                              In-app
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              certificatesApi.downloadPdf(
                                rec.registration_id,
                                `certificate-${event.slug}-${rec.cert_id}.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>PDF</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
