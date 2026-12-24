import ChatWindow from '@/components/ChatWindow';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Chat - RWKV Deep Research',
  description: '联网搜索与对话。',
};

const Home = () => {
  return <ChatWindow />;
};

export default Home;
