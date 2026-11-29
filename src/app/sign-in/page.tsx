import AccountPage from "../_components/account-page";

export const metadata = { title: "Sign in | Neutron" };

export default function SignInPage() {
  return <AccountPage signup={false} />;
}
