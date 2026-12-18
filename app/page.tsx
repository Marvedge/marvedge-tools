import { headers } from "next/headers";
import { HomeClient } from "@/components/HomeClient";
import { isPublicVoiceoverEnabled } from "@/lib/voiceover/config";

export default async function HomePage() {
  await headers();
  return <HomeClient voiceoverEnabled={isPublicVoiceoverEnabled()} />;
}
