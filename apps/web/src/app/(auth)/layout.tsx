import type { Metadata } from "next";
import { Topbar } from "@/components/topbar";
import { Column, Content, Grid, Stack } from "@/components/carbon";

export const metadata: Metadata = { robots: { index: false } };

/** Carbon's login pattern: one narrow column under the fixed header. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Topbar />
      <Content>
        <Grid>
          <Column sm={4} md={4} lg={6} xlg={5}>
            <Stack gap={7}>{children}</Stack>
          </Column>
        </Grid>
      </Content>
    </>
  );
}
