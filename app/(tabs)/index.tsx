import { useEffect } from "react";
import { useRouter } from "expo-router";

export default function TabsIndexRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/(tabs)/xcl");
  }, [router]);

  return null;
}
