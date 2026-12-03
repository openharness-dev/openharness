import { redirect } from "next/navigation";

// The app's front page is the dashboard (signed-out visitors go on to
// sign-in). The product site lives separately in apps/site.
export default function Home() {
  redirect("/dashboard");
}
