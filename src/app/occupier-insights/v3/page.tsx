import type { Metadata } from 'next';
import { OccupierReading } from './OccupierReading';
import { editorialContent } from './editorialContent';

export const metadata: Metadata = { title: editorialContent.title };

export default function Page() {
  return <OccupierReading />;
}
