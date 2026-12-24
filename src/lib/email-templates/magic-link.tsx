import * as React from "react";
import { Link, Text } from "@react-email/components";
import { EmailShell, styles } from "./_brand";
import { formatSignInCode } from "@/lib/sign-in-code";

interface MagicLinkEmailProps {
  siteName: string;
  confirmationUrl: string;
  token?: string;
}

/**
 * The sign-in code email. The code is shown in two groups with a non-breaking
 * space, so it reads "1234 5678" and never wraps onto two lines.
 */
export const MagicLinkEmail = ({ siteName, confirmationUrl, token }: MagicLinkEmailProps) => {
  const shown = token ? formatSignInCode(token, "\u00a0") : null;
  return (
    <EmailShell
      siteName={siteName}
      css={darkModeCss}
      preview={
        token
          ? `${formatSignInCode(token)} is your ${siteName} sign-in code`
          : `Your sign-in link for ${siteName}`
      }
    >
      <Text style={styles.h1}>Your sign-in code</Text>
      <Text style={styles.text}>
        Type this code into {siteName} on the device you are signing in on. It expires shortly.
      </Text>
      {shown ? (
        <div className="dm-code" style={styles.codeBox}>
          <Text className="dm-label" style={styles.codeLabel}>
            Sign-in code
          </Text>
          <Text className="dm-digits" style={codeText}>
            {shown}
          </Text>
          <Text className="dm-hint" style={styles.codeHint}>
            Works once. Never share it: {siteName} will never ask you for this code.
          </Text>
        </div>
      ) : null}
      <Text style={styles.small}>
        Signing in on this same device? You can also{" "}
        <Link href={confirmationUrl} style={styles.link}>
          open this link
        </Link>
        .
      </Text>
      <Text style={styles.small}>
        If you didn&apos;t request this, you can safely ignore this email.
      </Text>
    </EmailShell>
  );
};

export default MagicLinkEmail;

// Sized so eight digits and the gap fit on one line on a narrow phone.
const codeText = {
  ...styles.codeText,
  fontSize: "32px",
  letterSpacing: "4px",
  whiteSpace: "nowrap" as const,
};

// Rendered as a text child, which React may HTML-escape: keep this CSS free of >, &, and quotes.
const darkModeCss = `
  @media (prefers-color-scheme: dark) {
    .dm-code { background-color: #132446 !important; border-color: #F6A21E !important; }
    .dm-digits { color: #ffffff !important; }
    .dm-label { color: #F6A21E !important; }
    .dm-hint { color: #B7C0D4 !important; }
  }
  [data-ogsc] .dm-code { background-color: #132446 !important; }
  [data-ogsc] .dm-digits { color: #ffffff !important; }
  [data-ogsb] .dm-code { background-color: #132446 !important; }
  [data-ogsb] .dm-digits { color: #ffffff !important; }
`;
