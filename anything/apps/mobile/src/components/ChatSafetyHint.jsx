// Anti-phishing hints in chat (src/utils/paymentSafety.js).
//   <ChatSafetyHint variant="composer" />  above the message box when the draft holds a card number (Send is disabled:
//                                          the server refuses it too).
//   <ChatSafetyHint variant="received" />  under someone else's message that asks for a card, password or code.
import { Text, View } from "react-native";
import { ShieldAlert } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/constants/colors";
import { SPACING, TYPE } from "@/constants/theme";

export default function ChatSafetyHint({ variant = "received" }) {
  const { t } = useTranslation();
  const composer = variant === "composer";
  return (
    <View
      testID={composer ? "chat-safety-card-blocked" : "chat-safety-scam-warning"}
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: SPACING.xs,
        marginTop: composer ? 0 : 4,
        paddingHorizontal: composer ? SPACING.lg : 2,
        paddingTop: composer ? SPACING.sm : 0,
        maxWidth: composer ? undefined : "78%",
      }}
    >
      <ShieldAlert size={14} color={COLORS.coral} style={{ marginTop: 2 }} />
      <Text style={[TYPE.caption, { flex: 1, letterSpacing: 0, color: COLORS.warmBrown }]}>
        {t(composer ? "chatSafety.cardBlocked" : "chatSafety.scamWarning")}
      </Text>
    </View>
  );
}
