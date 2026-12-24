import { getSearxngURL } from '@/lib/config/serverRegistry';
import Search from './Search';
export const metadata = { title: 'RWKV Deep Research' };
export default function Page() {
  return (
    <Search
      configured={Boolean(process.env.RWKV_API_KEY)}
      web={Boolean(getSearxngURL())}
    />
  );
}
