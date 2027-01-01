import { useIsMobile } from "@avoid.quest/ui";
import { Toaster } from "@avoid.quest/ui/sonner";

const ON_THE_BAR = { top: 4 };

export function Messages() {
  const isPhone = useIsMobile();
  return (
    <Toaster
      mobileOffset={ON_THE_BAR}
      offset={isPhone ? ON_THE_BAR : undefined}
      position={isPhone ? "top-center" : undefined}
    />
  );
}
