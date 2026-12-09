import { cn, SearchInput } from "@avoid.quest/ui";
import type { SearchInputProps } from "@avoid.quest/ui";

type SearchFieldProps = Omit<SearchInputProps, "loading" | "type"> & {
  isSearching?: boolean;
};

/** The one search input: icon, compact height, spinner while a search runs. */
export function SearchField({
  className,
  inputClassName,
  isSearching = false,
  maxLength = 200,
  placeholder = "Search stations…",
  "aria-label": ariaLabel,
  ...props
}: SearchFieldProps) {
  return (
    <SearchInput
      aria-label={ariaLabel ?? placeholder.replace("…", "")}
      className={className}
      inputClassName={cn(
        "[&::-webkit-search-cancel-button]:opacity-60 [&::-webkit-search-cancel-button]:grayscale",
        isSearching && "[&::-webkit-search-cancel-button]:hidden",
        inputClassName
      )}
      loading={isSearching}
      maxLength={maxLength}
      placeholder={placeholder}
      type="search"
      {...props}
    />
  );
}
