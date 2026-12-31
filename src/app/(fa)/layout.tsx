import { rootMetadata, rootViewport } from "@/components/root";
import { FaDocument } from "@/components/root-fa";
import "../globals.css";

export const metadata = rootMetadata;
export const viewport = rootViewport;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <FaDocument>{children}</FaDocument>;
}
