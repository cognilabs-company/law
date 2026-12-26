"use client";

import { createContext, useContext } from "react";

// Which admin pages this account's own menu opens (AdminShell decides). A
// link drawn inside a page asks here, so it never leads somewhere the shell
// would turn the person away from.
const Pages = createContext<(path: string) => boolean>(() => false);
export const AdminPages = Pages.Provider;
export const useAdminPages = () => useContext(Pages);
