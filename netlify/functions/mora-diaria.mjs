import { firebase } from '../../server/admin.js';

export default async () => {
  const result = await firebase().service.accrueAll();
  console.log('Mora generada:', result.generated);
  return new Response('ok');
};

// 06:10 UTC = 01:10 en Panamá
export const config = { schedule: '10 6 * * *' };
