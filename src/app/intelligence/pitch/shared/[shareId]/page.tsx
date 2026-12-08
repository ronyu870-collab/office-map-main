import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SharedPresentation } from "@/src/components/pitch/workspace/SharedPresentation";
import { PitchPresentation, PitchShareMessage } from "@/src/components/pitch-v2/PitchPresentation";
import { pitchSharePath } from "@/src/lib/pitch/workspace/shareLink";
import { readV2ClientShare } from "@/src/lib/pitch/workspace/sharing-v2";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "共享演示",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharedPitchPage({ params, searchParams }: {
  params: Promise<{ shareId: string }>;
  searchParams?: Promise<{ view?: string | string[] }>;
}) {
  const { shareId } = await params;
  if (!pitchSharePath(shareId)) notFound();
  const id = shareId.toLowerCase();
  const clientView = (await searchParams)?.view === "client";
  let snapshot: Awaited<ReturnType<typeof readV2ClientShare>> = null;
  let readFailed = false;
  try {
    snapshot = await readV2ClientShare(id);
  } catch {
    readFailed = true;
  }
  if (readFailed) {
    if (clientView) return <PitchShareMessage temporary />;
  } else {
    if (snapshot?.status === "ready") return <PitchPresentation key={id} mode="client" deck={snapshot.deck} expiresAt={snapshot.expiresAt}
      shareId={id} allowTourBooking={snapshot.allowTourBooking} />;
    if (snapshot?.status === "unavailable" || clientView) return <PitchShareMessage />;
  }
  return <SharedPresentation shareId={id} />;
}
