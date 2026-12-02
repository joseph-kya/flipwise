import { createContext, useContext } from "react";
import type { Subject } from "./demoSubjects";
export const ContentContext = createContext<Subject[]>([]);
export const useSubjects = () => useContext(ContentContext);
