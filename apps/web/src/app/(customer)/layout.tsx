import { getTheme } from "@/lib/theme";
import { CustomerShellClient } from "./_components/CustomerShellClient";

export default async function CustomerLayout({
  children,
  cart,
}: {
  children: React.ReactNode;
  cart: React.ReactNode;
}) {
  const theme = await getTheme();
  return <CustomerShellClient theme={theme} cart={cart}>{children}</CustomerShellClient>;
}
