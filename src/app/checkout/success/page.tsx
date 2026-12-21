import { redirect } from 'next/navigation';

export default function CheckoutSuccessPage(): never {
  redirect('/events');
}
