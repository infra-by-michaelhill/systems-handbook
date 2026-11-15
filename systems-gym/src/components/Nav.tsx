import { NavLink } from "react-router-dom";

const navItems = [
  { to: "/", label: "Home" },
  { to: "/handbook", label: "Handbook" },
  { to: "/practice", label: "Practice" },
  { to: "/lessons", label: "Lessons" },
  { to: "/progress", label: "Progress" },
];

export function Nav() {
  return (
    <nav className="fixed inset-x-0 bottom-0 border-t border-slate-800 bg-slate-950/95 px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2 backdrop-blur">
      <ul className="mx-auto grid max-w-5xl grid-cols-5 gap-2">
        {navItems.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              aria-label={item.label}
              className={({ isActive }) =>
                [
                  "flex min-h-11 items-center justify-center rounded-xl px-2 text-sm font-medium transition",
                  isActive
                    ? "bg-sky-500 text-slate-950"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-100",
                ].join(" ")
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
