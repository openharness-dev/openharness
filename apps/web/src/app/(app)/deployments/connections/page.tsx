import { redirect } from "next/navigation";

// Cloud connections moved to their own section.
export default function OldConnectionsPage() {
  redirect("/cloud-accounts");
}
