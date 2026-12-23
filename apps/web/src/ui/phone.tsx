/** A phone number that a phone can call. */
export const Phone = ({ number }: { number: string }) => (
  <div>
    <a href={`tel:${number}`}>{number}</a>
  </div>
);
